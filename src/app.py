import json
import os
import re
import socket
import threading
import argparse
import webbrowser
import base64
import random
import time
import ctypes
import sys
import math
import shutil
import subprocess
import unicodedata
from html import escape
from datetime import datetime, timezone
from io import BytesIO
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
STATIC = ROOT / "static"
GENRES_PATH = ROOT / "config" / "genres.json"
LEGACY_GENRES_PATH = ROOT / "genres.json"
if not GENRES_PATH.is_file() and LEGACY_GENRES_PATH.is_file():
    GENRES_PATH = LEGACY_GENRES_PATH
CONFIG_HISTORY_PATH = ROOT / "data" / "config_history.json"
LEGACY_CONFIG_HISTORY_PATH = ROOT / "config_history.json"
if not CONFIG_HISTORY_PATH.is_file() and LEGACY_CONFIG_HISTORY_PATH.is_file():
    CONFIG_HISTORY_PATH = LEGACY_CONFIG_HISTORY_PATH
QUEUE_STATE_PATH = ROOT / "data" / "runtime" / "queue_state.json"
LEGACY_QUEUE_STATE_PATH = ROOT / "queue_state.json"
PORT = int(os.environ.get("PORT", "8080"))
ENABLE_SHUTDOWN_BUTTON = True  # Set False to hide and disable the shutdown button.
SEASONAL_THEMES = {"default", "jukebox", "spectrum", "explosion"}
LEGACY_GENRES = {"pagode", "sertanejo", "funk", "mpb", "rock", "forro", "samba", "bossa_nova", "axe", "piseiro", "arrocha", "trap", "rap", "gospel", "reggae", "tecnobrega", "indie"}
LEGACY_GENRE_ALIASES = {"funk": "funk_atual", "rock": "rock_brasileiro"}
DEFAULT_SPECTRUM_COLORS = "#FF1744,#FF3D00,#FF6D00,#FF9100,#FFB300,#FFCA28,#FFEA00,#C6FF00,#76FF03,#00E676,#00C853,#00BFA5,#1DE9B6,#00E5FF,#00B8D4,#03A9F4,#2196F3,#2979FF,#304FFE,#3D5AFE,#651FFF,#7C4DFF,#9C27B0,#D500F9,#E040FB,#F50057,#FF4081,#F06292,#FF80AB,#FF5252,#FFFFFF"
DEFAULT_VISUALIZER_SENSITIVITY = {"jukebox": 1.0, "spectrum": 1.0, "explosion": 1.0}

def normalize_spectrum_colors(value):
    if not isinstance(value, str):
        return None
    colors = [color.strip() for color in value.split(",")]
    if not 1 <= len(colors) <= 31 or any(not re.fullmatch(r"#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})", color) for color in colors):
        return None
    normalized = []
    for color in colors:
        digits = color.lstrip("#").upper()
        if len(digits) == 3:
            digits = "".join(char * 2 for char in digits)
        normalized.append("#" + digits)
    return ",".join(normalized)

def normalize_visualizer_sensitivity(value):
    normalized = dict(DEFAULT_VISUALIZER_SENSITIVITY)
    if not isinstance(value, dict):
        return normalized
    for theme in normalized:
        amount = value.get(theme)
        if isinstance(amount, (int, float)) and not isinstance(amount, bool) and math.isfinite(amount):
            normalized[theme] = round(min(2.5, max(0.5, float(amount))), 2)
    return normalized

def youtube_options(**options):
    deno = ROOT / "runtime" / "deno" / "deno.exe"
    node = shutil.which("node")
    if deno.is_file():
        options["js_runtimes"] = {"deno": {"path": str(deno)}}
    elif node:
        options["js_runtimes"] = {"node": {"path": node}}
    return {"quiet": True, "no_warnings": True, **options}

with GENRES_PATH.open(encoding="utf-8") as genres_file:
    GENRES = json.load(genres_file)

def load_saved_settings():
    try:
        history = json.loads(CONFIG_HISTORY_PATH.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {}
    saved = {}
    for entry in history:
        if entry.get("category") in ("genres", "queue") and isinstance(entry.get("values"), dict):
            saved.update(entry["values"])
    saved.pop("mini_show_video", None)
    if not isinstance(saved.get("visualizer_auto_start"), bool):
        saved["visualizer_auto_start"] = False
    if saved.get("seasonal_theme") not in SEASONAL_THEMES:
        saved["seasonal_theme"] = "default"
    saved["spectrum_colors"] = normalize_spectrum_colors(saved.get("spectrum_colors")) or DEFAULT_SPECTRUM_COLORS
    saved["visualizer_sensitivity"] = normalize_visualizer_sensitivity(saved.get("visualizer_sensitivity"))
    if isinstance(saved.get("selected_genres"), list):
        selected = saved["selected_genres"]
        if set(selected) == LEGACY_GENRES:
            saved["selected_genres"] = list(GENRES)
        else:
            selected = [LEGACY_GENRE_ALIASES.get(name, name) for name in selected]
            saved["selected_genres"] = list(dict.fromkeys(name for name in selected if name in GENRES)) or list(GENRES)
    return saved

def load_saved_queue():
    queue_path = QUEUE_STATE_PATH if QUEUE_STATE_PATH.exists() else LEGACY_QUEUE_STATE_PATH
    try:
        data = json.loads(queue_path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return [], -1
    if not isinstance(data, dict) or not isinstance(data.get("queue"), list):
        return [], -1
    queue = []
    for item in data["queue"]:
        if not isinstance(item, dict):
            continue
        video_id = str(item.get("id", ""))
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
            continue
        queue.append({
            "id": video_id,
            "title": str(item.get("title") or "Vídeo do YouTube"),
            "channel": str(item.get("channel") or "YouTube"),
            "thumbnail": f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg",
            "added_by": str(item.get("added_by") or "Convidado")[:30],
        })
    current = data.get("current", 0)
    if not isinstance(current, int) or not 0 <= current < len(queue):
        current = 0 if queue else -1
    return queue, current


saved_settings = load_saved_settings()
saved_queue, saved_current = load_saved_queue()
state = {
    "queue": saved_queue,
    "current": saved_current,
    "settings": {"repeat": False, "shuffle": False, "auto_play": True, "random_on_empty": False,
                 "remote_can_reorder": True, "remote_can_play": True,
                 "visualizer_auto_start": False, "seasonal_theme": "default", "spectrum_colors": DEFAULT_SPECTRUM_COLORS,
                 "visualizer_sensitivity": dict(DEFAULT_VISUALIZER_SENSITIVITY),
                 "selected_genres": list(GENRES)},
}
state["settings"].update(saved_settings)
lock = threading.Lock()
runtime = {"remote_url": "", "remote_qr": "", "wifi_qr": "", "wifi_status": ""}
audio_condition = threading.Condition()
audio_capture = {"running": False, "error": None, "packet": None, "version": 0, "clients": 0, "stop": None, "thread": None}


def capture_system_audio(stop_event):
    import numpy as np
    import soundcard as sc

    sample_rate = 44100
    fft_size = 8192
    hop_size = 2048
    speaker = sc.default_speaker()
    loopback = sc.get_microphone(speaker.name, include_loopback=True)
    if not loopback.isloopback:
        raise RuntimeError("A saída padrão não disponibilizou um canal de captura loopback.")

    window = np.hanning(fft_size).astype(np.float32)
    frequencies = np.fft.rfftfreq(fft_size, 1 / sample_rate)
    sub_mask = (frequencies >= 25) & (frequencies < 100)
    bass_mask = (frequencies >= 100) & (frequencies < 250)
    mid_mask = (frequencies >= 250) & (frequencies < 2000)
    treble_mask = (frequencies >= 2000) & (frequencies < 18000)
    low_mask = (frequencies >= 25) & (frequencies < 250)
    spectrum_edges = np.geomspace(25, 18000, 32)
    spectrum_masks = [
        (frequencies >= low) & (frequencies < high)
        for low, high in zip(spectrum_edges[:-1], spectrum_edges[1:])
    ]
    smoothed_spectrum = np.zeros(31, dtype=np.float32)
    smoothed_impact = np.zeros(4, dtype=np.float32)
    previous_low = None
    sample_buffer = np.zeros(fft_size, dtype=np.float32)
    average_flux = 0.0
    beat_at = 0.0
    beat_pulse = 0.0

    with loopback.recorder(samplerate=sample_rate, blocksize=hop_size) as recorder:
        while not stop_event.is_set():
            samples = recorder.record(numframes=hop_size)
            current_half = np.asarray(samples, dtype=np.float32).mean(axis=1)
            if current_half.size != hop_size:
                continue
            sample_buffer = np.concatenate((sample_buffer[hop_size:], current_half))
            spectrum = np.abs(np.fft.rfft(sample_buffer * window)) / max(float(window.sum()), 1.0) * 2.0
            level = lambda mask: min(1.0, (float(np.sqrt(np.sum(spectrum[mask] ** 2))) * 6.0) ** 0.75)
            impact = [level(mask) for mask in (sub_mask, bass_mask, mid_mask, treble_mask)]
            smoothed_impact = smoothed_impact * 0.78 + np.asarray(impact, dtype=np.float32) * 0.22
            impact = smoothed_impact.tolist()
            bands = [max(impact[0], impact[1]), impact[2], impact[3]]
            current_spectrum = np.asarray([
                min(1.0, (float(np.sqrt(np.sum(spectrum[mask] ** 2))) * 6.0) ** 0.75)
                for mask in spectrum_masks
            ], dtype=np.float32)
            smoothed_spectrum = smoothed_spectrum * 0.78 + current_spectrum * 0.22
            low = spectrum[low_mask]
            flux = (
                float(np.maximum(low - previous_low, 0).mean() / max(float(low.mean()), 1e-5))
                if previous_low is not None else 0.0
            )
            previous_low = low.copy()
            now = time.monotonic()
            if flux > max(0.12, average_flux * 1.55) and now - beat_at > 0.24:
                beat_at = now
                beat_pulse = 1.0
            else:
                beat_pulse *= 0.88
            average_flux = average_flux * 0.94 + flux * 0.06
            with audio_condition:
                audio_capture["packet"] = {"bands": bands, "impact": impact, "spectrum": smoothed_spectrum.tolist(), "beat": beat_pulse}
                audio_capture["version"] += 1
                audio_condition.notify_all()


def audio_capture_worker(stop_event):
    error = None
    ole32 = None
    com_initialized = False
    try:
        # SoundCard initializes COM while importing its Windows backend. Only
        # initialize here if another part of the process imported it already.
        soundcard_was_loaded = "soundcard.mediafoundation" in sys.modules
        if os.name == "nt" and soundcard_was_loaded:
            ole32 = ctypes.OleDLL("ole32")
            result = ole32.CoInitializeEx(None, 0)
            if result < 0:
                raise RuntimeError(f"Falha ao inicializar COM para o áudio (0x{result & 0xFFFFFFFF:08X}).")
            com_initialized = True
        capture_system_audio(stop_event)
    except Exception as exc:
        error = str(exc) or "Não foi possível capturar o áudio de saída do PC."
    finally:
        if com_initialized:
            ole32.CoUninitialize()
        with audio_condition:
            audio_capture["running"] = False
            audio_capture["error"] = error
            audio_condition.notify_all()


def start_audio_capture():
    with audio_condition:
        previous_thread = audio_capture["thread"]
        if audio_capture["running"] and previous_thread and previous_thread.is_alive():
            return
    if previous_thread and previous_thread.is_alive():
        previous_thread.join(timeout=1.0)
    with audio_condition:
        thread = audio_capture["thread"]
        if audio_capture["running"] and thread and thread.is_alive():
            return
        stop_event = threading.Event()
        thread = threading.Thread(target=audio_capture_worker, args=(stop_event,), daemon=True)
        audio_capture.update({"running": True, "error": None, "packet": None, "version": 0, "stop": stop_event, "thread": thread})
        thread.start()


def stop_audio_capture():
    with audio_condition:
        stop_event = audio_capture.get("stop")
        thread = audio_capture.get("thread")
        if stop_event:
            stop_event.set()
        audio_capture["running"] = False
        audio_condition.notify_all()
    if thread and thread is not threading.current_thread():
        thread.join(timeout=1.0)


def send_audio_event(handler, event, data):
    message = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    handler.wfile.write(f"event: {event}\ndata: {message}\n\n".encode("utf-8"))
    handler.wfile.flush()


def save_queue_state():
    with lock:
        saved = {"queue": state["queue"], "current": state["current"]}
    temporary_path = QUEUE_STATE_PATH.with_suffix(".tmp")
    try:
        QUEUE_STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
        temporary_path.write_text(json.dumps(saved, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary_path.replace(QUEUE_STATE_PATH)
    except OSError as exc:
        return str(exc)
    return None


def append_config_history(category, values):
    try:
        history = json.loads(CONFIG_HISTORY_PATH.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        history = []
    history.append({"timestamp": datetime.now(timezone.utc).isoformat(), "category": category, "values": values})
    CONFIG_HISTORY_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_HISTORY_PATH.write_text(json.dumps(history[-200:], ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def youtube_id(value):
    value = value.strip()
    match = re.search(r"(?:v=|youtu\.be/|/shorts/|/embed/)([A-Za-z0-9_-]{11})", value)
    if match:
        return match.group(1)
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", value):
        return value
    return None


def search_youtube(query, offset=0, limit=10):
    try:
        import yt_dlp
    except ImportError:
        raise RuntimeError("Pesquisa indisponível. Instale as dependências com: pip install -r requirements.txt")
    options = youtube_options(extract_flat=True, skip_download=True)
    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(f"ytsearch{offset + limit}:" + query, download=False)
    results = []
    for item in info.get("entries", [])[offset:offset + limit]:
        if not item or not item.get("id"):
            continue
        video_id = item["id"]
        results.append({
            "id": video_id,
            "title": item.get("title") or "Vídeo sem título",
            "channel": item.get("channel") or item.get("uploader") or "YouTube",
            "thumbnail": f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg",
        })
    return results


class RodaSomHTTPServer(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        error = sys.exc_info()[1]
        if isinstance(error, (BrokenPipeError, ConnectionAbortedError, ConnectionResetError)):
            return
        super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send_json(self, data, status=200):
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.end_headers()
        self.wfile.write(raw)

    def read_json(self):
        length = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(length) or b"{}")

    def is_remote_request(self):
        referer = urlparse(self.headers.get("Referer", ""))
        return referer.path == "/remote" and referer.netloc == self.headers.get("Host")

    def is_local_request(self):
        host = urlparse(f"//{self.headers.get('Host', '')}").hostname
        return host in {"localhost", "127.0.0.1", "::1"}

    def is_panel_request(self):
        referer = urlparse(self.headers.get("Referer", ""))
        return self.is_local_request() and referer.path == "/" and referer.netloc == self.headers.get("Host")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/visualizer/events":
            return self.stream_audio_spectrum()
        if parsed.path == "/":
            if not self.is_local_request():
                self.send_response(302)
                self.send_header("Location", "/conectar")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return
            refresh_remote_address()
        if parsed.path == "/api/state":
            with lock:
                payload = snapshot()
            return self.send_json(payload)
        if parsed.path == "/api/genres":
            return self.send_json({"genres": GENRES})
        if parsed.path == "/api/history":
            try:
                history = json.loads(CONFIG_HISTORY_PATH.read_text(encoding="utf-8"))
            except (FileNotFoundError, json.JSONDecodeError):
                history = []
            return self.send_json({"history": history})
        if parsed.path == "/api/search":
            query = parse_qs(parsed.query).get("q", [""])[0].strip()
            try:
                offset = max(0, int(parse_qs(parsed.query).get("offset", [0])[0]))
                limit = min(10, max(1, int(parse_qs(parsed.query).get("limit", [10])[0])))
            except ValueError:
                return self.send_json({"error": "Paginação inválida"}, 400)
            if len(query) < 2:
                return self.send_json({"results": []})
            try:
                return self.send_json({"results": search_youtube(query, offset, limit), "offset": offset, "limit": limit})
            except Exception as exc:
                return self.send_json({"error": str(exc)}, 500)
        file_name = "remote.html" if parsed.path == "/remote" else "connect.html" if parsed.path == "/conectar" else "index.html" if parsed.path == "/" else None
        if file_name:
            return self.serve_file(STATIC / file_name, "text/html; charset=utf-8", html_context=True)
        if parsed.path.startswith("/static/"):
            path = STATIC / parsed.path.removeprefix("/static/")
            resolved_path = path.resolve()
            if resolved_path.is_file() and STATIC.resolve() in resolved_path.parents:
                content_type = {
                    ".css": "text/css; charset=utf-8",
                    ".js": "text/javascript; charset=utf-8",
                    ".svg": "image/svg+xml",
                    ".woff2": "font/woff2",
                }.get(resolved_path.suffix.lower(), "application/octet-stream")
                return self.serve_file(resolved_path, content_type)
        self.send_json({"error": "Não encontrado"}, 404)

    def stream_audio_spectrum(self):
        if not self.is_panel_request():
            return self.send_json({"error": "Use o visualizador pelo painel local."}, 403)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-store")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        last_version = -1
        with audio_condition:
            audio_capture["clients"] += 1
        try:
            while True:
                with audio_condition:
                    if (audio_capture["version"] == last_version
                            and audio_capture["running"] and not audio_capture["error"]):
                        audio_condition.wait(timeout=1.0)
                    running = audio_capture["running"]
                    error = audio_capture["error"]
                    packet = audio_capture["packet"]
                    version = audio_capture["version"]
                if error:
                    send_audio_event(self, "capture-error", {"error": error})
                    break
                if not running:
                    send_audio_event(self, "capture-stopped", {})
                    break
                if packet and version != last_version:
                    send_audio_event(self, "spectrum", packet)
                    last_version = version
                else:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, TimeoutError, OSError):
            pass
        finally:
            with audio_condition:
                audio_capture["clients"] = max(0, audio_capture["clients"] - 1)
                should_stop = audio_capture["clients"] == 0 and audio_capture["running"]
            if should_stop:
                stop_audio_capture()

    def serve_file(self, path, content_type, html_context=False):
        raw = path.read_bytes()
        if html_context:
            raw = raw.decode("utf-8")
            raw = raw.replace("__REMOTE_QR__", runtime["remote_qr"])
            raw = raw.replace("__WIFI_QR__", runtime["wifi_qr"])
            raw = raw.replace("__WIFI_QR_HIDDEN__", "" if runtime["wifi_qr"] else "hidden")
            raw = raw.replace("__WIFI_STATUS__", escape(runtime["wifi_status"]))
            raw = raw.replace("__ENABLE_SHUTDOWN_BUTTON__", str(ENABLE_SHUTDOWN_BUTTON).lower())
            raw = raw.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path in ("/api/visualizer/start", "/api/visualizer/stop"):
            if not self.is_panel_request():
                return self.send_json({"error": "Use o visualizador pelo painel local."}, 403)
            if parsed.path.endswith("/start"):
                start_audio_capture()
                return self.send_json({"ok": True})
            stop_audio_capture()
            return self.send_json({"ok": True})
        if parsed.path == "/api/shutdown":
            if not ENABLE_SHUTDOWN_BUTTON:
                return self.send_json({"error": "Encerramento pelo painel desativado."}, 404)
            if not self.is_panel_request():
                return self.send_json({"error": "Use o botao de encerramento no painel local."}, 403)
        if self.is_remote_request() and parsed.path not in ("/api/queue", "/api/select", "/api/move"):
            return self.send_json({"error": "Acao remota bloqueada pelas configuracoes do painel."}, 403)
        try:
            data = self.read_json()
            if parsed.path == "/api/shutdown":
                error = save_queue_state()
                if error:
                    return self.send_json({"error": f"Não foi possível salvar a fila: {error}"}, 500)
                self.send_json({"ok": True})
                threading.Timer(0.5, self.server.shutdown).start()
                return
            if parsed.path == "/api/queue":
                return self.add_item(data)
            if parsed.path == "/api/next":
                with lock:
                    should_fill = advance_queue() and state["settings"]["random_on_empty"]
                    payload = snapshot()
                if should_fill:
                    return self.start_random_track()
                return self.send_json(payload)
            if parsed.path == "/api/previous":
                with lock:
                    if state["queue"] and state["current"] > 0:
                        state["current"] -= 1
                    payload = snapshot()
                return self.send_json(payload)
            if parsed.path == "/api/select":
                index = int(data.get("index", -1))
                with lock:
                    if self.is_remote_request() and not state["settings"]["remote_can_play"]:
                        return self.send_json({"error": "Acao remota bloqueada pelas configuracoes do painel."}, 403)
                    if not 0 <= index < len(state["queue"]):
                        return self.send_json({"error": "Música inválida"}, 400)
                    state["current"] = index
                    payload = snapshot()
                return self.send_json(payload)
            if parsed.path == "/api/move":
                return self.move_item(data)
            if parsed.path == "/api/history":
                category = str(data.get("category") or "")
                if category not in ("video", "genres", "queue"):
                    return self.send_json({"error": "Categoria inválida"}, 400)
                append_config_history(category, data.get("values") or {})
                return self.send_json({"ok": True})
            if parsed.path == "/api/ended":
                with lock:
                    if state["settings"]["auto_play"]:
                        should_fill = advance_queue() and state["settings"]["random_on_empty"]
                    elif (state["settings"]["random_on_empty"] and state["queue"]
                          and state["current"] == len(state["queue"]) - 1):
                        state["current"] = -1
                        should_fill = True
                    else:
                        should_fill = False
                    payload = snapshot()
                if should_fill:
                    return self.start_random_track()
                return self.send_json(payload)
            if parsed.path == "/api/settings":
                if "seasonal_theme" in data and (
                    not isinstance(data["seasonal_theme"], str)
                    or data["seasonal_theme"] not in SEASONAL_THEMES
                ):
                    return self.send_json({"error": "Tema sazonal inválido"}, 400)
                if "spectrum_colors" in data:
                    colors = normalize_spectrum_colors(data["spectrum_colors"])
                    if colors is None:
                        return self.send_json({"error": "Informe de 1 a 31 cores hex vÃ¡lidas separadas por vÃ­rgula."}, 400)
                    data["spectrum_colors"] = colors
                if "visualizer_sensitivity" in data:
                    if not isinstance(data["visualizer_sensitivity"], dict):
                        return self.send_json({"error": "Sensibilidade dos visualizadores inválida"}, 400)
                    data["visualizer_sensitivity"] = normalize_visualizer_sensitivity(data["visualizer_sensitivity"])
                with lock:
                    for key in ("repeat", "shuffle", "auto_play", "random_on_empty", "remote_can_reorder", "remote_can_play", "visualizer_auto_start"):
                        if key in data:
                            state["settings"][key] = bool(data[key])
                    if "seasonal_theme" in data:
                        state["settings"]["seasonal_theme"] = data["seasonal_theme"]
                    if "spectrum_colors" in data:
                        state["settings"]["spectrum_colors"] = data["spectrum_colors"]
                    if "visualizer_sensitivity" in data:
                        state["settings"]["visualizer_sensitivity"] = data["visualizer_sensitivity"]
                    if data.get("repeat"):
                        state["settings"]["random_on_empty"] = False
                    if data.get("random_on_empty"):
                        state["settings"]["repeat"] = False
                    if "selected_genres" in data:
                        selected = data["selected_genres"]
                        if not isinstance(selected, list):
                            return self.send_json({"error": "Seleção de gêneros inválida"}, 400)
                        selected = [name for name in selected if name in GENRES]
                        if not selected:
                            return self.send_json({"error": "Marque pelo menos um gênero"}, 400)
                        state["settings"]["selected_genres"] = selected
                    append_config_history("genres", {"selected_genres": list(state["settings"]["selected_genres"])})
                    append_config_history("queue", {key: state["settings"][key] for key in ("repeat", "shuffle", "auto_play", "random_on_empty", "remote_can_reorder", "remote_can_play", "visualizer_auto_start", "seasonal_theme", "spectrum_colors", "visualizer_sensitivity")})
                    payload = snapshot()
                return self.send_json(payload)
            if parsed.path == "/api/clear":
                with lock:
                    state["queue"].clear()
                    state["current"] = -1
                return self.send_json(snapshot())
            if parsed.path == "/api/remove":
                index = int(data.get("index", -1))
                with lock:
                    if not 0 <= index < len(state["queue"]):
                        return self.send_json({"error": "Música inválida"}, 400)
                    state["queue"].pop(index)
                    if not state["queue"]:
                        state["current"] = -1
                    elif index < state["current"]:
                        state["current"] -= 1
                    elif index == state["current"]:
                        state["current"] = min(state["current"], len(state["queue"]) - 1)
                return self.send_json(snapshot())
            self.send_json({"error": "Não encontrado"}, 404)
        except Exception as exc:
            self.send_json({"error": str(exc)}, 400)

    def move_item(self, data):
        index = int(data.get("index", -1))
        direction = int(data.get("direction", 0))
        if direction not in (-1, 1):
            return self.send_json({"error": "Direção inválida"}, 400)
        with lock:
            if self.is_remote_request() and not state["settings"]["remote_can_reorder"]:
                return self.send_json({"error": "Acao remota bloqueada pelas configuracoes do painel."}, 403)
            target = index + direction
            if not 0 <= index < len(state["queue"]) or not 0 <= target < len(state["queue"]):
                return self.send_json(snapshot())
            state["queue"][index], state["queue"][target] = state["queue"][target], state["queue"][index]
            if state["current"] == index:
                state["current"] = target
            elif state["current"] == target:
                state["current"] = index
            payload = snapshot()
        return self.send_json(payload)

    def add_item(self, data):
        video_id = youtube_id(str(data.get("url") or data.get("id") or ""))
        if not video_id:
            return self.send_json({"error": "Cole um link válido do YouTube."}, 400)
        item = {
            "id": video_id,
            "title": data.get("title") or "Vídeo do YouTube",
            "channel": data.get("channel") or "YouTube",
            "thumbnail": f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg",
            "added_by": str(data.get("added_by") or "Convidado")[:30],
        }
        with lock:
            was_empty = not state["queue"]
            state["queue"].append(item)
            if was_empty or state["current"] < 0:
                state["current"] = 0 if was_empty else len(state["queue"]) - 1
            payload = snapshot()
        return self.send_json(payload, 201)

    def start_random_track(self):
        try:
            item = random_youtube_music()
        except Exception as exc:
            return self.send_json({"error": f"NÃ£o consegui buscar uma mÃºsica surpresa: {exc}"}, 502)
        with lock:
            if state["current"] < 0 and state["settings"]["random_on_empty"]:
                state["queue"].append(item)
                state["current"] = len(state["queue"]) - 1
            payload = snapshot()
        return self.send_json(payload)


def snapshot():
    return {
        "queue": list(state["queue"]),
        "current": state["current"],
        "settings": dict(state["settings"]),
    }

def advance_queue():
    count = len(state["queue"])
    if not count:
        state["current"] = -1
    elif state["settings"]["shuffle"] and count > 1:
        options = [index for index in range(count) if index != state["current"]]
        state["current"] = random.choice(options)
    elif state["current"] < 0:
        state["current"] = 0
    elif state["current"] + 1 < count:
        state["current"] += 1
    elif state["settings"]["repeat"]:
        state["current"] = 0
    else:
        state["current"] = -1
        return True
    return False


def random_youtube_music():
    try:
        import yt_dlp
    except ImportError as exc:
        raise RuntimeError("instale yt-dlp com: python -m pip install -r requirements.txt") from exc
    with lock:
        selected = list(state["settings"].get("selected_genres") or GENRES)
    selected = [name for name in selected if name in GENRES] or list(GENRES)
    genre = random.choice(selected)
    artist = random.choice(GENRES[genre]["artistas"])
    search_term = GENRES[genre].get("busca") or f"{GENRES[genre]['label']} música brasileira"
    query = f"{artist} {search_term}"
    options = youtube_options(extract_flat=True, skip_download=True)
    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(f"ytsearch20:{query}", download=False)
    entries = [entry for entry in info.get("entries", []) if entry and entry.get("id")]
    if not entries:
        raise RuntimeError("a pesquisa não retornou músicas")
    selected = random.choice(entries)
    video_id = selected["id"]
    return {
        "id": video_id,
        "title": selected.get("title") or "Música surpresa",
        "channel": selected.get("channel") or selected.get("uploader") or "YouTube",
        "thumbnail": f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg",
        "added_by": "Música surpresa",
    }


def local_ip():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def refresh_remote_address():
    ip = local_ip()
    runtime["remote_url"] = f"http://{ip}:{PORT}/remote"
    try:
        runtime["remote_qr"] = qr_data_uri(runtime["remote_url"])
    except ImportError:
        runtime["remote_qr"] = ""
    refresh_wifi_qr()


def netsh_field(output, *labels):
    wanted = {"".join(char for char in unicodedata.normalize("NFKD", label.lower()) if not unicodedata.combining(char)) for label in labels}
    for line in output.splitlines():
        name, separator, value = line.partition(":")
        normalized = "".join(char for char in unicodedata.normalize("NFKD", name.strip().lower()) if not unicodedata.combining(char))
        if separator and normalized in wanted:
            return value.strip()
    return ""


def wifi_qr_payload(ssid, authentication, password):
    auth = authentication.lower()
    if "open" in auth or "aberta" in auth:
        kind = "nopass"
    elif "wep" in auth:
        kind = "WEP"
        if not password:
            raise ValueError("Não foi possível ler a senha salva desta rede Wi-Fi.")
    elif any(marker in auth for marker in ("wpa", "personal", "pessoal", "psk")) or password:
        kind = "WPA"
        if not password:
            raise ValueError("Não foi possível ler a senha salva desta rede Wi-Fi.")
    else:
        raise ValueError("O tipo de segurança desta rede não permite criar um QR de conexão automática.")

    def escaped(value):
        return "".join("\\" + char if char in "\\;,:"
                       else char for char in value)

    payload = f"WIFI:T:{kind};S:{escaped(ssid)};"
    if kind != "nopass":
        payload += f"P:{escaped(password)};"
    return payload + ";"


def refresh_wifi_qr():
    runtime["wifi_qr"] = ""
    if os.name != "nt":
        runtime["wifi_status"] = "A detecção automática do Wi-Fi está disponível no Windows."
        return
    try:
        result = subprocess.run(["netsh", "wlan", "show", "interfaces"], capture_output=True, text=True, errors="replace", timeout=5, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        ssid = netsh_field(result.stdout, "SSID") if result.returncode == 0 else ""
        if not ssid:
            raise ValueError("Não foi possível identificar uma rede Wi-Fi ativa neste computador.")
        authentication = netsh_field(result.stdout, "Authentication", "Autenticação")
        profile = subprocess.run(["netsh", "wlan", "show", "profile", f"name={ssid}", "key=clear"], capture_output=True, text=True, errors="replace", timeout=5, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        password = netsh_field(profile.stdout, "Key Content", "Conteúdo da Chave", "Conteudo da Chave") if profile.returncode == 0 else ""
        runtime["wifi_qr"] = qr_data_uri(wifi_qr_payload(ssid, authentication, password))
        runtime["wifi_status"] = f"Rede detectada: {ssid}"
    except (OSError, subprocess.SubprocessError, ValueError, ImportError) as exc:
        runtime["wifi_status"] = str(exc) or "Não foi possível gerar o QR do Wi-Fi."



def qr_data_uri(value):
    import qrcode
    image = qrcode.make(value)
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")



if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="RodaSom — fila compartilhada de músicas")
    parser.add_argument("--open-browser", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    ip = local_ip()
    runtime["remote_url"] = f"http://{ip}:{PORT}/remote"
    try:
        import qrcode
        runtime["remote_qr"] = qr_data_uri(runtime["remote_url"])
    except ImportError:
        pass
    server = RodaSomHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"RodaSom · Painel: http://localhost:{PORT}/")
    print(f"Celulares: {runtime['remote_url']}")
    print("Pressione Ctrl+C para encerrar.")
    if args.open_browser:
        threading.Timer(1, lambda: webbrowser.open(f"http://localhost:{PORT}/")).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSalvando a fila e encerrando o servidor...")
    finally:
        stop_audio_capture()
        save_error = save_queue_state()
        if save_error:
            print(f"Nao foi possivel salvar a fila: {save_error}")
        else:
            print("Fila salva.")
        server.server_close()
        print("Servidor encerrado.")

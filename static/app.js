const $ = (selector) => document.querySelector(selector);
const favicon = document.createElement('link');
favicon.rel = 'icon';
favicon.type = 'image/svg+xml';
favicon.href = '/static/favicon.svg';
document.head.appendChild(favicon);
const queueStyles = document.createElement('link');
queueStyles.rel = 'stylesheet';
queueStyles.href = '/static/queue.css';
document.head.appendChild(queueStyles);
let lastState = null;
let activeTrackKey = null;
let ytPlayer = null;
let ytApiReady = false;
let endRequestFor = null;
let visualizerStream = null;
let visualizerEvents = null;
let visualizerBands = [0, 0, 0];
let visualizerImpact = [0, 0, 0, 0];
let visualizerBassDropPulse = 0;
let visualizerSpectrum = new Array(31).fill(0);
let visualizerSensitivity = {jukebox: 1, spectrum: 1, explosion: 1};
let visualizerMode = null;
let spectrumContext = null;
let spectrumColors = ['#FF1744', '#FF3D00', '#FF6D00', '#FF9100', '#FFB300', '#FFCA28', '#FFEA00', '#C6FF00', '#76FF03', '#00E676', '#00C853', '#00BFA5', '#1DE9B6', '#00E5FF', '#00B8D4', '#03A9F4', '#2196F3', '#2979FF', '#304FFE', '#3D5AFE', '#651FFF', '#7C4DFF', '#9C27B0', '#D500F9', '#E040FB', '#F50057', '#FF4081', '#F06292', '#FF80AB', '#FF5252', '#FFFFFF'];
const explosionColors = [...spectrumColors];
let visualizerFrame = null;
let visualizerTimer = null;
let visualizerGl = null;
let visualizerProgram = null;
let visualizerTextures = [];
let visualizerFramebuffers = [];
let visualizerSpectrumTexture = null;
let visualizerUniforms = null;
let visualizerFront = -1;
let visualizerSize = '';
let visualizerBeatPulse = 0;
let visualizerInitAttempted = false;

async function api(path, options = {}) {
  const response = await fetch(path, {headers: {'Content-Type': 'application/json'}, ...options});
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Algo deu errado');
  return body;
}

function recordConfigHistory(category, values) {
  api('/api/history', {method: 'POST', body: JSON.stringify({category, values})}).catch(() => {});
}

function escapeHtml(value) {
  return String(value).replace(/[&<>\'"]/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  }[char]));
}

function itemMarkup(item, index, options = {}) {
  const removable = Boolean(options.removable);
  const reorderable = Boolean(options.reorderable);
  const selectable = options.selectable !== false;
  const by = item.added_by ? ` · por ${escapeHtml(item.added_by)}` : '';
  const controls = reorderable ? `<div class="reorder-controls"><button class="move-up" data-index="${index}" aria-label="Mover para cima" ${index === 0 ? 'disabled' : ''}>↑</button><button class="move-down" data-index="${index}" aria-label="Mover para baixo" ${index === lastState.queue.length - 1 ? 'disabled' : ''}>↓</button></div>` : '';
  const active = lastState.current === index ? ' active' : '';
  return `<article class="queue-item${active}${selectable ? ' selectable' : ''}"${selectable ? ` data-select-index="${index}"` : ''}${reorderable ? ' draggable="true"' : ''}><img src="${item.thumbnail}" alt=""><div class="item-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.channel || 'YouTube')}${by}</small></div>${controls}${removable ? `<button class="remove" data-index="${index}" aria-label="Remover">×</button>` : ''}</article>`;
}

function playerKey(item) {
  return item ? item.id : null;
}

function mountCurrentTrack() {
  if (!ytApiReady || !lastState || !$('#player')) return;
  const item = lastState.queue[lastState.current];
  const key = playerKey(item, lastState.current);
  if (!item) {
    if (ytPlayer) ytPlayer.destroy();
    ytPlayer = null;
    activeTrackKey = null;
    $('#player').innerHTML = '<div class="player-empty">Adicione uma música para começar</div>';
    return;
  }
  if (key === activeTrackKey) return;
  activeTrackKey = key;
  endRequestFor = null;
  if (ytPlayer && typeof ytPlayer.loadVideoById === 'function') {
    ytPlayer.loadVideoById(item.id);
    return;
  }
  $('#player').innerHTML = '<div id="youtube-player"></div>';
  ytPlayer = new YT.Player('youtube-player', {
    videoId: item.id,
    playerVars: {autoplay: 1, playsinline: 1, rel: 0, enablejsapi: 1},
    events: {
      onReady: (event) => { event.target.playVideo(); applyVideoPreferences(); },
      onStateChange: handlePlayerState,
      onError: () => {
        const message = $('#playback-message');
        if (message) message.textContent = 'O YouTube não conseguiu reproduzir este vídeo.';
      },
    },
  });
}

function applyVideoPreferences() {
  const mode = localStorage.getItem('fila-video-mode') || 'video';
  $('#player')?.classList.toggle('audio-only', mode === 'audio');
  const audioToggle = $('#audio-only-toggle');
  if (audioToggle) audioToggle.checked = mode === 'audio';
  updateAudioOnlyButton();
}

function updateAudioOnlyButton() {
  const player = $('#player');
  if (!player || !ytPlayer) return;
  let banner = $('#audio-banner');
  if (!banner) {
    player.insertAdjacentHTML('afterbegin', '<img class="audio-banner" id="audio-banner" alt="">');
    banner = $('#audio-banner');
  }
  const item = lastState?.queue[lastState.current];
  banner.src = item?.thumbnail || '';
  banner.alt = item ? `Capa de ${item.title}` : '';
  let button = $('#audio-play-toggle');
  if (!button) {
    player.insertAdjacentHTML('beforeend', '<button class="audio-play-toggle" id="audio-play-toggle" type="button"></button>');
    button = $('#audio-play-toggle');
    button.addEventListener('click', () => {
      if (ytPlayer.getPlayerState() === YT.PlayerState.PLAYING) ytPlayer.pauseVideo();
      else ytPlayer.playVideo();
    });
  }
  const playing = ytPlayer.getPlayerState() === YT.PlayerState.PLAYING;
  button.textContent = playing ? 'Pausar' : 'Retomar';
  button.setAttribute('aria-label', playing ? 'Pausar música' : 'Retomar música');
}

function setupVideoControls() {
  if (!document.body.classList.contains('panel') || !$('.player-controls')) return;
  $('.player-controls').insertAdjacentHTML('afterend', '<div class="video-settings"><span>Ajuste a qualidade nas configurações do vídeo.</span><label class="audio-toggle"><input id="audio-only-toggle" type="checkbox"><span>Somente áudio</span></label></div>');
  $('#audio-only-toggle').addEventListener('change', (event) => { const mode = event.target.checked ? 'audio' : 'video'; localStorage.setItem('fila-video-mode', mode); recordConfigHistory('video', {mode}); applyVideoPreferences(); });
  restoreVideoPreferences().finally(() => applyVideoPreferences());
}

function setupAudioVisualizerControl() {
  if (!$('.video-settings')) return;
  const button = document.createElement('button');
  button.id = 'audio-visualizer-toggle';
  button.className = 'visualizer-toggle';
  button.type = 'button';
  button.textContent = 'Analisar áudio do PC';
  button.hidden = true;
  const status = document.createElement('span');
  status.id = 'audio-visualizer-status';
  status.className = 'visualizer-status';
  status.setAttribute('role', 'status');
  $('.video-settings').append(button, status);
  button.addEventListener('click', toggleAudioVisualizer);
}

function initializeAlchemyRenderer(canvas) {
  visualizerInitAttempted = true;
  visualizerGl = canvas.getContext('webgl', {alpha: true, antialias: false, premultipliedAlpha: false});
  if (!visualizerGl) return false;
  const vertexSource = 'attribute vec2 aPosition; varying vec2 vUv; void main(){ vUv=aPosition*0.5+0.5; gl_Position=vec4(aPosition,0.0,1.0); }';
  const fragmentSource = `precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uPrev;
    uniform sampler2D uSpectrum;
    uniform vec2 uResolution;
    uniform vec3 uBands;
    uniform vec3 uAccent;
    uniform vec3 uDetail;
    uniform float uTime;
    uniform float uBeat;
    uniform float uHasFeedback;
    uniform float uCopyOnly;
    uniform float uExplosion;
    void main(){
      if(uCopyOnly>0.5){gl_FragColor=texture2D(uPrev,vUv);return;}
      vec2 p=vUv-0.5;
      float aspect=uResolution.x/uResolution.y;
      p.x*=aspect;
      float radius=length(p);
      float angle=atan(p.y,p.x);
      float turn=0.002*sin(uTime*0.21)+uBeat*0.024+uBands.x*0.009;
      mat2 rot=mat2(cos(turn),-sin(turn),sin(turn),cos(turn));
      vec2 alchemyWarp=rot*p*(1.002+uBands.x*0.014);
      alchemyWarp+=vec2(sin(vUv.y*13.0+uTime*0.19+uBands.y*3.0),cos(vUv.x*11.0-uTime*0.16+uBands.z*4.0))*0.004*(0.2+uBands.y+uBeat);
      float pull=(0.018+uBands.x*0.055+uBeat*0.025)*exp(-radius*1.8)*uExplosion;
      float twist=(0.025+uBands.y*0.09+uBands.x*0.08)*exp(-radius*2.2)*uExplosion;
      mat2 vortex=mat2(cos(twist),-sin(twist),sin(twist),cos(twist));
      vec2 gravityWarp=vortex*p*(1.0+pull);
      vec2 warped=mix(alchemyWarp,gravityWarp,uExplosion);
      vec2 oldUv=vec2(warped.x/aspect,warped.y)+0.5;
      vec3 oldColor=vec3(0.0);
      if(uHasFeedback>0.5) oldColor=texture2D(uPrev,clamp(oldUv,0.002,0.998)).rgb*mix(0.88,0.78,uExplosion);
      float normalizedAngle=fract((angle+3.14159265)/6.2831853);
      float channel=floor(normalizedAngle*31.0);
      float channelValue=texture2D(uSpectrum,vec2((channel+0.5)/32.0,0.5)).r;
      float scenePhase=mod(uTime*0.10,3.0);
      float sceneIndex=floor(scenePhase);
      float sceneFade=smoothstep(0.80,1.0,fract(uTime*0.10));
      float baseRadial=1.0-step(0.5,sceneIndex);
      float baseTunnel=step(0.5,sceneIndex)*(1.0-step(1.5,sceneIndex));
      float baseWave=step(1.5,sceneIndex);
      float radialMode=mix(baseRadial,step(1.5,sceneIndex),sceneFade);
      float tunnelMode=mix(baseTunnel,1.0-step(0.5,sceneIndex),sceneFade);
      float waveMode=mix(baseWave,step(0.5,sceneIndex)*(1.0-step(1.5,sceneIndex)),sceneFade);
      float modeA=radialMode;
      float modeB=tunnelMode;
      float modeC=waveMode;
      float petals=3.0+floor(uBands.y*6.0)+floor(modeB*5.0);
      float orbit=0.22+sin(angle*petals+uTime*(0.32+uBands.x*0.8))*((0.025+uBands.x*0.09)+modeA*0.045)+uBeat*0.065+channelValue*0.10;
      float halo=exp(-abs(radius-orbit)*(24.0+modeA*20.0-uBands.y*8.0));
      float spiralPhase=angle*(3.0+modeB*7.0)+radius*(24.0+uBands.y*28.0)-uTime*(0.45+uBands.x*1.8)+sin(angle*2.0+uTime*0.4)*uBands.z*2.0;
      float spiral=exp(-abs(sin(spiralPhase))*mix(34.0,15.0,modeB))*exp(-radius*(0.9+modeC));
      float spokes=exp(-abs(sin(angle*(7.0+modeC*17.0)+sin(radius*18.0-uTime)*0.7))*mix(52.0,24.0,uBands.z))*exp(-radius*1.6);
      float rings=exp(-abs(sin(radius*(34.0+uBands.y*22.0)-uTime*(0.7+uBands.x*2.0)+uBeat*2.0))*mix(46.0,21.0,modeA+uBeat*0.35))*exp(-radius*1.2);
      float barAngle=abs(fract(normalizedAngle*31.0)-0.5);
      float barEnd=0.20+channelValue*0.38+uBeat*0.10;
      float bars=(1.0-smoothstep(0.08,0.19,barAngle))*smoothstep(0.17,0.20,radius)*(1.0-smoothstep(barEnd-0.018,barEnd+0.012,radius));
      float waveIndex=floor(vUv.x*31.0);
      float waveValue=texture2D(uSpectrum,vec2((waveIndex+0.5)/32.0,0.5)).r;
      float waveY=0.5+sin(vUv.x*22.0+uTime*(0.8+uBands.y*3.0))*((0.025+waveValue*0.30)+uBeat*0.04);
      float waveform=exp(-abs(vUv.y-waveY)*180.0);
      waveform+=exp(-abs(vUv.y-(1.0-waveY))*180.0)*0.55;
      float sparks=exp(-abs(sin(angle*19.0-radius*48.0+uTime*(0.4+uBands.z)+uBands.y*5.0))*72.0)*exp(-radius*2.0);
      float core=exp(-radius*(5.0+modeC*8.0))*(0.035+uBeat*0.34+uBands.x*0.08);
      float radialShape=(halo*(0.06+uBands.x*0.20+uBeat*0.35)+bars*(0.16+channelValue*0.35)+core)*radialMode;
      float tunnelShape=(spiral*(0.05+uBands.y*0.20)+spokes*(0.04+uBands.z*0.18)+rings*(0.04+uBands.x*0.12))*tunnelMode;
      float waveShape=waveform*(0.12+waveValue*0.75+uBeat*0.25)*waveMode;
      float contourRadius=0.20+channelValue*(0.04+uBands.x*0.06)+uBeat*0.035;
      contourRadius+=sin(angle*6.0-uTime*(0.35+uBands.y))*((0.018+uBands.y*0.018)+uBeat*0.012);
      contourRadius+=sin(angle*11.0+uTime*0.22)*0.006;
      float fluidContour=exp(-abs(radius-contourRadius)*(64.0-uBands.z*16.0));
      float accretion=exp(-radius*(8.0+uBands.x*8.0))*(0.035+uBands.x*0.18+uBeat*0.38);
      float shockwave=exp(-abs(radius-(0.28+uBeat*0.12))*62.0)*uBeat;
      float explosionShape=(fluidContour*(0.12+channelValue*0.50+uBands.x*0.22)+accretion+shockwave*0.75)*uExplosion;
      vec3 explosionFresh=mix(uAccent,uDetail,0.5+0.5*sin(angle*2.0-uTime*0.3))*(explosionShape+spiral*uBands.y*0.045*uExplosion);
      vec3 alchemyFresh=uAccent*(radialShape+tunnelShape+waveShape);
      alchemyFresh+=uDetail*((sparks*(0.025+uBands.z*0.14)+spiral*modeB*0.07+rings*modeB*0.06)+waveform*waveValue*waveMode*0.22);
      vec3 fresh=mix(alchemyFresh,explosionFresh,uExplosion);
      vec3 result=min(oldColor+fresh,vec3(1.0));
      float alpha=clamp(max(max(result.r,result.g),result.b)*1.3,0.0,0.75);
      gl_FragColor=vec4(result,alpha);
    }`;
  const compile = (type, source) => {
    const shader = visualizerGl.createShader(type);
    visualizerGl.shaderSource(shader, source);
    visualizerGl.compileShader(shader);
    if (!visualizerGl.getShaderParameter(shader, visualizerGl.COMPILE_STATUS)) throw new Error(visualizerGl.getShaderInfoLog(shader));
    return shader;
  };
  try {
    visualizerProgram = visualizerGl.createProgram();
    visualizerGl.attachShader(visualizerProgram, compile(visualizerGl.VERTEX_SHADER, vertexSource));
    visualizerGl.attachShader(visualizerProgram, compile(visualizerGl.FRAGMENT_SHADER, fragmentSource));
    visualizerGl.linkProgram(visualizerProgram);
    if (!visualizerGl.getProgramParameter(visualizerProgram, visualizerGl.LINK_STATUS)) throw new Error(visualizerGl.getProgramInfoLog(visualizerProgram));
    visualizerGl.useProgram(visualizerProgram);
    visualizerUniforms = Object.fromEntries(['uPrev', 'uSpectrum', 'uResolution', 'uBands', 'uAccent', 'uDetail', 'uTime', 'uBeat', 'uHasFeedback', 'uCopyOnly', 'uExplosion'].map((name) => [name, visualizerGl.getUniformLocation(visualizerProgram, name)]));
    const vertices = visualizerGl.createBuffer();
    visualizerGl.bindBuffer(visualizerGl.ARRAY_BUFFER, vertices);
    visualizerGl.bufferData(visualizerGl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), visualizerGl.STATIC_DRAW);
    const position = visualizerGl.getAttribLocation(visualizerProgram, 'aPosition');
    visualizerGl.enableVertexAttribArray(position);
    visualizerGl.vertexAttribPointer(position, 2, visualizerGl.FLOAT, false, 0, 0);
    visualizerGl.uniform1i(visualizerUniforms.uPrev, 0);
    visualizerGl.uniform1i(visualizerUniforms.uSpectrum, 1);
    visualizerSpectrumTexture = visualizerGl.createTexture();
    visualizerGl.activeTexture(visualizerGl.TEXTURE1);
    visualizerGl.bindTexture(visualizerGl.TEXTURE_2D, visualizerSpectrumTexture);
    visualizerGl.texParameteri(visualizerGl.TEXTURE_2D, visualizerGl.TEXTURE_MIN_FILTER, visualizerGl.NEAREST);
    visualizerGl.texParameteri(visualizerGl.TEXTURE_2D, visualizerGl.TEXTURE_MAG_FILTER, visualizerGl.NEAREST);
    visualizerGl.texParameteri(visualizerGl.TEXTURE_2D, visualizerGl.TEXTURE_WRAP_S, visualizerGl.CLAMP_TO_EDGE);
    visualizerGl.texParameteri(visualizerGl.TEXTURE_2D, visualizerGl.TEXTURE_WRAP_T, visualizerGl.CLAMP_TO_EDGE);
    visualizerGl.texImage2D(visualizerGl.TEXTURE_2D, 0, visualizerGl.RGBA, 32, 1, 0, visualizerGl.RGBA, visualizerGl.UNSIGNED_BYTE, new Uint8Array(128));
    visualizerGl.activeTexture(visualizerGl.TEXTURE0);
    visualizerTextures = [visualizerGl.createTexture(), visualizerGl.createTexture()];
    visualizerFramebuffers = [visualizerGl.createFramebuffer(), visualizerGl.createFramebuffer()];
    visualizerTextures.forEach((texture, index) => {
      visualizerGl.bindTexture(visualizerGl.TEXTURE_2D, texture);
      visualizerGl.texParameteri(visualizerGl.TEXTURE_2D, visualizerGl.TEXTURE_MIN_FILTER, visualizerGl.LINEAR);
      visualizerGl.texParameteri(visualizerGl.TEXTURE_2D, visualizerGl.TEXTURE_MAG_FILTER, visualizerGl.LINEAR);
      visualizerGl.texParameteri(visualizerGl.TEXTURE_2D, visualizerGl.TEXTURE_WRAP_S, visualizerGl.CLAMP_TO_EDGE);
      visualizerGl.texParameteri(visualizerGl.TEXTURE_2D, visualizerGl.TEXTURE_WRAP_T, visualizerGl.CLAMP_TO_EDGE);
      visualizerGl.bindFramebuffer(visualizerGl.FRAMEBUFFER, visualizerFramebuffers[index]);
      visualizerGl.framebufferTexture2D(visualizerGl.FRAMEBUFFER, visualizerGl.COLOR_ATTACHMENT0, visualizerGl.TEXTURE_2D, texture, 0);
    });
    visualizerGl.bindFramebuffer(visualizerGl.FRAMEBUFFER, null);
    return true;
  } catch (error) {
    console.error('Não foi possível iniciar o visualizador WebGL:', error);
    visualizerGl = null;
    return false;
  }
}

function releaseAlchemyRenderer() {
  $('#audio-visualizer-background')?.remove();
  visualizerGl?.getExtension('WEBGL_lose_context')?.loseContext();
  visualizerGl = null;
  visualizerProgram = null;
  visualizerTextures = [];
  visualizerFramebuffers = [];
  visualizerSpectrumTexture = null;
  visualizerUniforms = null;
  visualizerInitAttempted = false;
  visualizerSize = '';
}

function syncWmpVisualizer(settings) {
  if (document.activeElement !== $('#spectrum-colors')) spectrumColors = normalizeSpectrumColors(settings.spectrum_colors) || spectrumColors;
  const theme = settings.seasonal_auto === false ? settings.seasonal_theme : 'default';
  const mode = ['jukebox', 'spectrum', 'explosion'].includes(theme) ? theme : null;
  const button = $('#audio-visualizer-toggle');
  if (!button) return;
  button.hidden = !mode;
  if (!mode) {
    if (visualizerStream) stopAudioVisualizer('');
    releaseAlchemyRenderer();
    $('#audio-spectrum-background')?.remove();
    spectrumContext = null;
    visualizerMode = null;
    return;
  }
  const canvasMode = mode === 'spectrum';
  const previousCanvasMode = visualizerMode === 'spectrum';
  if (visualizerMode !== mode) {
    if (canvasMode && !previousCanvasMode) {
      releaseAlchemyRenderer();
      document.body.insertAdjacentHTML('beforeend', '<canvas id="audio-spectrum-background" aria-hidden="true"></canvas>');
      spectrumContext = $('#audio-spectrum-background').getContext('2d');
    } else if (!canvasMode && previousCanvasMode) {
      $('#audio-spectrum-background')?.remove();
      spectrumContext = null;
    }
    visualizerMode = mode;
  }
  if (canvasMode) {
    button.disabled = !spectrumContext;
    button.textContent = visualizerStream ? 'Parar visualização' : 'Iniciar espectro · 31 canais';
    const status = $('#audio-visualizer-status');
    if (status && !visualizerStream && !status.textContent) status.textContent = '31 faixas de frequência em cores hex; altura e brilho acompanham a música.';
    return;
  }
  if (!$('#audio-visualizer-background')) document.body.insertAdjacentHTML('beforeend', '<canvas id="audio-visualizer-background" aria-hidden="true"></canvas>');
  if (!visualizerInitAttempted && !initializeAlchemyRenderer($('#audio-visualizer-background'))) {
    button.disabled = true;
    statusMessage('Este navegador não conseguiu iniciar a renderização WebGL.');
    return;
  }
  if (!visualizerGl) {
    button.disabled = true;
    statusMessage('Este navegador não conseguiu iniciar a renderização WebGL.');
    return;
  }
  button.disabled = false;
  button.textContent = visualizerStream ? 'Parar visualização' : mode === 'explosion' ? 'Iniciar explosão sonora' : 'Iniciar Alchemy · WMP 9';
  const status = $('#audio-visualizer-status');
  if (status && !visualizerStream && !status.textContent) status.textContent = mode === 'explosion'
    ? 'Graves puxam o fundo para o núcleo; as batidas lançam ondas de energia.'
    : 'Analisa o áudio de saída do PC enquanto estiver ligada. O som não é gravado nem enviado pela rede.';
}

function statusMessage(message) {
  const status = $('#audio-visualizer-status');
  if (status) status.textContent = message;
}

async function toggleAudioVisualizer() {
  const status = $('#audio-visualizer-status');
  const button = $('#audio-visualizer-toggle');
  if (visualizerStream) {
    stopAudioVisualizer('Analise do audio encerrada.');
    return;
  }
  button.disabled = true;
  status.textContent = visualizerMode === 'spectrum' ? 'Iniciando espectro de áudio...'
    : visualizerMode === 'explosion' ? 'Iniciando impactos e batidas...'
      : 'Iniciando captura de áudio do PC...';
  try {
    await api('/api/visualizer/start', {method: 'POST', body: '{}'});
    visualizerStream = true;
    visualizerEvents = new EventSource('/api/visualizer/events');
    visualizerEvents.addEventListener('spectrum', (event) => {
      const packet = JSON.parse(event.data);
      visualizerBands = (packet.bands || [0, 0, 0]).map((value) => Math.max(0, Math.min(1, Number(value) || 0)));
      visualizerSpectrum = (packet.spectrum || []).slice(0, 31).map((value) => Math.max(0, Math.min(1, Number(value) || 0)));
      while (visualizerSpectrum.length < 31) visualizerSpectrum.push(0);
      const impactGain = visualizerSensitivity.explosion || 1;
      const nextImpact = (packet.impact || [0, 0, 0, 0]).slice(0, 4).map((value) => Math.max(0, Math.min(1, (Number(value) || 0) * impactGain)));
      while (nextImpact.length < 4) nextImpact.push(0);
      const previousSub = visualizerImpact[0];
      if (visualizerBassDropPulse < 0.18 && ((previousSub < 0.2 && nextImpact[0] > 0.34) || (previousSub > 0.42 && nextImpact[0] < previousSub - 0.18))) visualizerBassDropPulse = 1;
      visualizerImpact = nextImpact;
      visualizerBeatPulse = Math.max(0, Math.min(1, Number(packet.beat) || 0));
      if (!visualizerFrame && !visualizerTimer) drawAudioVisualizer();
    });
    visualizerEvents.addEventListener('capture-error', (event) => {
      const packet = JSON.parse(event.data);
      stopAudioVisualizer(packet.error || 'Nao foi possivel capturar o audio do PC.', false);
    });
    visualizerEvents.addEventListener('capture-stopped', () => {
      stopAudioVisualizer('Captura de audio encerrada.', false);
    });
    visualizerEvents.onerror = () => {
      if (visualizerStream) status.textContent = 'Reconectando ao analisador local...';
    };
    status.textContent = visualizerMode === 'spectrum'
      ? 'Espectro ativo: 31 canais reagem às frequências do áudio do PC.'
      : visualizerMode === 'explosion'
        ? 'Subgrave, grave, médios, agudos e quedas de grave geram impactos e vibração visual.'
        : 'FFT e detector de batidas ativos em todo o áudio de saída do PC.';
    drawAudioVisualizer();
  } catch (error) {
    status.textContent = error.message || 'Nao foi possivel iniciar a analise de audio local.';
  } finally {
    button.disabled = false;
  }
}

function stopAudioVisualizer(message, notifyServer = true) {
  const wasActive = Boolean(visualizerStream);
  visualizerEvents?.close();
  visualizerEvents = null;
  visualizerStream = null;
  visualizerBands = [0, 0, 0];
  visualizerImpact = [0, 0, 0, 0];
  visualizerSpectrum = new Array(31).fill(0);
  visualizerBeatPulse = 0;
  visualizerBassDropPulse = 0;
  cancelAnimationFrame(visualizerFrame);
  clearTimeout(visualizerTimer);
  visualizerFrame = null;
  visualizerTimer = null;
  visualizerFront = -1;
  if (visualizerGl) {
    visualizerTextures.forEach((texture, index) => {
      visualizerGl.bindFramebuffer(visualizerGl.FRAMEBUFFER, visualizerFramebuffers[index]);
      visualizerGl.clearColor(0, 0, 0, 0);
      visualizerGl.clear(visualizerGl.COLOR_BUFFER_BIT);
    });
    visualizerGl.bindFramebuffer(visualizerGl.FRAMEBUFFER, null);
    visualizerGl.clearColor(0, 0, 0, 0);
    visualizerGl.clear(visualizerGl.COLOR_BUFFER_BIT);
  }
  const spectrumCanvas = $('#audio-spectrum-background');
  if (spectrumCanvas && spectrumContext) spectrumContext.clearRect(0, 0, spectrumCanvas.width, spectrumCanvas.height);
  if (wasActive && notifyServer) api('/api/visualizer/stop', {method: 'POST', body: '{}'}).catch(() => {});
  const button = $('#audio-visualizer-toggle');
  if (button) button.textContent = visualizerMode === 'explosion' ? 'Iniciar explosão sonora' : visualizerMode === 'spectrum' ? 'Iniciar espectro · 31 canais' : 'Analisar áudio do PC';
  if ($('#audio-visualizer-status')) $('#audio-visualizer-status').textContent = message;
}

function resizeAlchemyBuffers() {
  const canvas = $('#audio-visualizer-background');
  const gl = visualizerGl;
  if (!canvas || !gl) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  const size = `${width}x${height}`;
  if (size === visualizerSize) return;
  visualizerSize = size;
  canvas.width = width;
  canvas.height = height;
  gl.viewport(0, 0, width, height);
  visualizerTextures.forEach((texture, index) => {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, visualizerFramebuffers[index]);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('WebGL framebuffer is incomplete');
  });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  visualizerFront = -1;
}

function hexColor(value) {
  const hex = value.replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((part) => part + part).join('') : hex;
  return [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16) / 255);
}

function normalizeSpectrumColors(value) {
  if (typeof value !== 'string') return null;
  const colors = value.split(',').map((color) => color.trim());
  if (!colors.length || colors.length > 31 || colors.some((color) => !/^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color))) return null;
  return colors.map((color) => {
    let hex = color.replace(/^#/, '').toUpperCase();
    if (hex.length === 3) hex = [...hex].map((digit) => digit + digit).join('');
    return `#${hex}`;
  });
}

function spectrumLevelColor(hex, level) {
  const brightness = 0.32 + level * 0.68;
  return `#${[1, 3, 5].map((offset) => Math.round(parseInt(hex.slice(offset, offset + 2), 16) * brightness).toString(16).padStart(2, '0')).join('')}`;
}

function drawSpectrumVisualizer() {
  const canvas = $('#audio-spectrum-background');
  const ctx = spectrumContext;
  if (!canvas || !ctx) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.clearRect(0, 0, width, height);
  const slot = width / 31;
  const barWidth = Math.max(2, slot * 0.48);
  const axis = height * 0.54;
  const maxHeight = Math.min(height * 0.22, 180 * ratio);
  ctx.save();
  ctx.setLineDash([3 * ratio, 5 * ratio]);
  ctx.lineWidth = ratio;
  ctx.strokeStyle = 'rgba(220, 232, 255, 0.12)';
  for (let index = 0; index < 31; index++) {
    const x = (index + 0.5) * slot;
    ctx.beginPath();
    ctx.moveTo(x, axis - maxHeight);
    ctx.lineTo(x, axis + maxHeight);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(235, 242, 255, 0.28)';
  ctx.beginPath();
  ctx.moveTo(0, axis);
  ctx.lineTo(width, axis);
  ctx.stroke();
  for (let index = 0; index < 31; index++) {
    const level = Math.min(1, (visualizerSpectrum[index] || 0) * (visualizerSensitivity.spectrum || 1));
    const x = index * slot + (slot - barWidth) / 2;
    const barHeight = maxHeight * (0.025 + level * 0.975);
    const color = spectrumLevelColor(spectrumColors[index % spectrumColors.length], level);
    ctx.globalAlpha = 0.28 + level * 0.72;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = (3 + level * 15) * ratio;
    ctx.fillRect(x, axis - barHeight, barWidth, barHeight);
    ctx.fillRect(x, axis, barWidth, barHeight * 0.72);
    ctx.beginPath();
    ctx.arc(x + barWidth / 2, axis, 2.4 * ratio, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function scheduleAudioVisualizerFrame() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    visualizerTimer = setTimeout(() => { visualizerFrame = requestAnimationFrame(drawAudioVisualizer); }, 100);
  } else {
    visualizerFrame = requestAnimationFrame(drawAudioVisualizer);
  }
}

function drawAudioVisualizer() {
  if (!visualizerStream) return;
  if (visualizerMode === 'spectrum') {
    try {
      drawSpectrumVisualizer();
    } catch (error) {
      console.error('Error rendering the 31-channel spectrum:', error);
      stopAudioVisualizer('Spectrum rendering stopped.');
      return;
    }
    scheduleAudioVisualizerFrame();
    return;
  }
  const gl = visualizerGl;
  const canvas = $('#audio-visualizer-background');
  if (!canvas || !gl) return;
  try {
    resizeAlchemyBuffers();
    const sensitivity = visualizerSensitivity[visualizerMode] || 1;
    const scale = (value) => Math.min(1, value * sensitivity);
    const [bass, mid, treble] = visualizerBands.map(scale);
    const beat = scale(visualizerBeatPulse);
    const style = getComputedStyle(document.documentElement);
    const accent = hexColor(style.getPropertyValue('--accent').trim());
    const detail = hexColor(style.getPropertyValue('--season-detail').trim());
    const write = visualizerFront === 0 ? 1 : 0;
    const read = visualizerFront >= 0 ? visualizerFront : 1 - write;
    gl.useProgram(visualizerProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, visualizerTextures[read]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, visualizerFramebuffers[write]);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1f(visualizerUniforms.uCopyOnly, 0);
    gl.uniform1f(visualizerUniforms.uHasFeedback, visualizerFront >= 0 ? 1 : 0);
    gl.uniform1f(visualizerUniforms.uExplosion, visualizerMode === 'explosion' ? 1 : 0);
    gl.uniform2f(visualizerUniforms.uResolution, canvas.width, canvas.height);
    gl.uniform3f(visualizerUniforms.uBands, bass, mid, treble);
    const spectrumPixels = new Uint8Array(128);
    visualizerSpectrum.forEach((value, index) => {
      spectrumPixels[index * 4] = Math.round(scale(value) * 255);
      spectrumPixels[index * 4 + 3] = 255;
    });
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, visualizerSpectrumTexture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 32, 1, gl.RGBA, gl.UNSIGNED_BYTE, spectrumPixels);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform3fv(visualizerUniforms.uAccent, accent);
    gl.uniform3fv(visualizerUniforms.uDetail, detail);
    gl.uniform1f(visualizerUniforms.uTime, performance.now() / 1000);
    gl.uniform1f(visualizerUniforms.uBeat, beat);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.bindTexture(gl.TEXTURE_2D, visualizerTextures[write]);
    gl.uniform1f(visualizerUniforms.uCopyOnly, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    visualizerFront = write;
    visualizerBeatPulse *= 0.91;
  } catch (error) {
    console.error('Erro ao desenhar a visualiza??o Alchemy:', error);
    stopAudioVisualizer('A renderiza??o gr?fica foi interrompida.');
    return;
  }
  scheduleAudioVisualizerFrame();
}

async function restoreVideoPreferences() {
  const hasMode = localStorage.getItem('fila-video-mode');
  try {
    const data = await api('/api/history');
    const saved = {};
    (data.history || []).filter((entry) => entry.category === 'video').forEach((entry) => Object.assign(saved, entry.values || {}));
    if (saved.mode) localStorage.setItem('fila-video-mode', saved.mode);
    else if (hasMode) localStorage.setItem('fila-video-mode', hasMode);
  } catch (error) {
    console.warn('Não foi possível restaurar as preferências de vídeo', error);
  }
}

async function handlePlayerState(event) {
  updateAudioOnlyButton();
  if (event.data !== YT.PlayerState.ENDED || !lastState) return;
  const settings = lastState.settings || {};
  if (!settings.auto_play && !settings.random_on_empty) return;
  const endedKey = activeTrackKey;
  if (endRequestFor === endedKey) return;
  endRequestFor = endedKey;
  try {
    const nextState = await api('/api/ended', {method: 'POST', body: '{}'});
    render(nextState);
    if (playerKey(nextState.queue[nextState.current], nextState.current) === endedKey && ytPlayer) {
      endRequestFor = null;
      ytPlayer.seekTo(0, true);
      ytPlayer.playVideo();
    }
  } catch (error) {
    const message = $('#playback-message');
    if (message) message.textContent = error.message;
  }
}

function render(state) {
  lastState = state;
  const queue = state.queue || [];
  const previousQueueIds = knownQueueIds;
  knownQueueIds = queue.map((item) => item.id);
  if (previousQueueIds && knownQueueIds.some((id) => !previousQueueIds.includes(id))) playQueueAlert();
  const settings = state.settings || {};
  visualizerSensitivity = {...visualizerSensitivity, ...(settings.visualizer_sensitivity || {})};
  if ($('#count')) $('#count').textContent = `${queue.length} ${queue.length === 1 ? 'música' : 'músicas'}`;
  if ($('#queue')) $('#queue').innerHTML = queue.length
    ? queue.map((item, index) => itemMarkup(item, index, {removable: true, reorderable: true})).join('')
    : '<div class="empty">A fila está vazia.<br><span>Use o controle remoto para adicionar.</span></div>';
  if ($('#queue-count')) $('#queue-count').textContent = `${queue.length} ${queue.length === 1 ? 'música' : 'músicas'}`;
  if ($('#mini-list')) $('#mini-list').innerHTML = queue.length
    ? queue.map((item, index) => itemMarkup(item, index, {reorderable: settings.remote_can_reorder !== false, selectable: settings.remote_can_play !== false})).join('')
    : '<div class="hint">Nenhuma música adicionada ainda.</div>';
  if ($('#status-dot')) $('#status-dot').classList.add('on');
  if ($('#now-label')) $('#now-label').textContent = state.current >= 0 ? `#${state.current + 1}` : '—';
  document.querySelectorAll('[data-setting]').forEach((button) => {
    const active = Boolean(settings[button.dataset.setting]);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  if ($('#remote-can-reorder')) $('#remote-can-reorder').checked = settings.remote_can_reorder !== false;
  if ($('#remote-can-play')) $('#remote-can-play').checked = settings.remote_can_play !== false;
  window.applySeasonalPreferences?.(settings, queue[state.current]);
  if ($('#seasonal-auto')) {
    const automatic = settings.seasonal_auto !== false;
    const autoCheckbox = $('#seasonal-auto');
    const manualOptions = $('#seasonal-manual');
    const themeSelect = $('#seasonal-theme');
    if (autoCheckbox.checked !== automatic) autoCheckbox.checked = automatic;
    if (manualOptions.hidden !== automatic) manualOptions.hidden = automatic;
    const selectedTheme = settings.seasonal_theme || 'default';
    if (themeSelect.value !== selectedTheme) {
      themeSelect.value = selectedTheme;
      renderThemePreview(selectedTheme);
    }
    updateSpectrumPaletteEditor(settings);
    updateVisualizerSensitivitySettings(visualizerSensitivity);
  }
  mountCurrentTrack();
  syncWmpVisualizer(settings);
}

function updateVisualizerSensitivitySettings(values) {
  const section = $('.sensitivity-settings');
  const selectedTheme = $('#seasonal-theme')?.value;
  const manualTheme = $('#seasonal-auto')?.checked === false;
  const sensitivityTheme = {alchemy: 'jukebox', spectrum: 'spectrum', explosion: 'explosion'};
  const showSensitivity = manualTheme && Object.values(sensitivityTheme).includes(selectedTheme);
  if (section) {
    section.hidden = !showSensitivity;
    section.querySelectorAll('[data-sensitivity-theme]').forEach((control) => {
      control.hidden = control.dataset.sensitivityTheme !== selectedTheme;
    });
  }
  Object.entries({jukebox: 'alchemy', spectrum: 'spectrum', explosion: 'explosion'}).forEach(([mode, id]) => {
    const input = $(`#sensitivity-${id}`);
    const output = $(`#sensitivity-${id}-value`);
    if (!input || !output) return;
    const value = Number(values[mode]) || 1;
    if (document.activeElement !== input) input.value = String(value);
    output.value = `${Number(input.value).toFixed(1)}×`;
  });
}

async function refresh() {
  try { render(await api('/api/state')); }
  catch (error) { console.error(error); }
}

let knownQueueIds = null;
let alertAudio = null;

function unlockAlertAudio() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  if (!alertAudio) alertAudio = new AudioContextClass();
  if (alertAudio.state === 'suspended') alertAudio.resume();
}

function playQueueAlert() {
  if (!alertAudio) return;
  const start = alertAudio.currentTime;
  [880, 1320].forEach((frequency, offset) => {
    const oscillator = alertAudio.createOscillator();
    const gain = alertAudio.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start + offset * 0.12);
    gain.gain.exponentialRampToValueAtTime(0.12, start + offset * 0.12 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset * 0.12 + 0.1);
    oscillator.connect(gain).connect(alertAudio.destination);
    oscillator.start(start + offset * 0.12);
    oscillator.stop(start + offset * 0.12 + 0.11);
  });
}

async function saveSelectedGenres(event) {
  if (event.target.type !== 'checkbox') return;
  const selected = [...document.querySelectorAll('#genre-options input:checked')].map((input) => input.value);
  if (!selected.length) {
    event.target.checked = true;
    $('#settings-message').textContent = 'Marque pelo menos um genero.';
    return;
  }
  try {
    render(await api('/api/settings', {method: 'POST', body: JSON.stringify({selected_genres: selected})}));
    $('#settings-message').textContent = '';
  } catch (error) {
    event.target.checked = (lastState?.settings?.selected_genres || []).includes(event.target.value);
    $('#settings-message').textContent = error.message;
  }
}

const seasonalThemeOptions = {
  default: {label: 'Tema normal', colors: ['#14221c', '#f3c45b', '#fff2dc']},
  christmas: {label: 'Natal · verde, vermelho e dourado', colors: ['#14251c', '#df6651', '#f0c966']},
  'new-year': {label: 'Ano Novo · azul e dourado', colors: ['#151c30', '#f0c96d', '#a9c4ef']},
  carnival: {label: 'Carnaval · roxo, amarelo e turquesa', colors: ['#211736', '#ffd54f', '#55d1c2']},
  jukebox: {label: 'Windows Media Player 9 · Alchemy', colors: ['#09121f', '#53b9ff', '#cceaff']},
  spectrum: {label: 'Spectrum · 31 canais em arco-íris', colors: ['#090D16', '#FF1744', '#00E5FF']},
  explosion: {label: 'Explosão sonora · subgrave, médios e agudos', colors: ['#100C13', '#FF6D00', '#00E5FF']},
};

function renderThemePreview(theme) {
  const preview = $('#theme-preview');
  const option = seasonalThemeOptions[theme] || seasonalThemeOptions.default;
  if (!preview) return;
  preview.replaceChildren(...option.colors.map((color) => {
    const swatch = document.createElement('span');
    swatch.style.backgroundColor = color;
    swatch.setAttribute('aria-hidden', 'true');
    return swatch;
  }));
  preview.setAttribute('aria-label', `Prévia de cores: ${option.label}`);
}

function renderSpectrumPalettePreview(colors) {
  const preview = $('#spectrum-palette-preview');
  if (!preview) return;
  preview.replaceChildren(...colors.map((color) => {
    const swatch = document.createElement('span');
    swatch.style.backgroundColor = color;
    swatch.title = color;
    swatch.setAttribute('aria-hidden', 'true');
    return swatch;
  }));
}

function updateSpectrumPaletteEditor(settings) {
  const editor = $('#spectrum-colors-settings');
  const input = $('#spectrum-colors');
  if (!editor || !input) return;
  const colors = normalizeSpectrumColors(settings.spectrum_colors);
  editor.hidden = settings.seasonal_auto !== false || settings.seasonal_theme !== 'spectrum';
  if (colors && document.activeElement !== input) input.value = colors.join(', ');
  renderSpectrumPalettePreview(document.activeElement === input ? normalizeSpectrumColors(input.value) || colors || spectrumColors : colors || spectrumColors);
}

function setupGeneralSettings() {
  if (!document.body.classList.contains('panel')) return;
  const topbar = $('.topbar');
  if (!topbar || $('#settings-popover')) return;
  const shutdownButtonMarkup = document.body.dataset.shutdownButton === 'true'
    ? '<section class="settings-danger"><p>ENCERRAR O SERVIDOR</p><button id="shutdown-server" class="shutdown-button" type="button">Encerrar e salvar a fila</button></section>'
    : '';
  const seasonalSettingsMarkup = `<section class="seasonal-settings">
    <label class="seasonal-auto"><input id="seasonal-auto" type="checkbox" checked> Temas sazonais automáticos</label>
    <div id="seasonal-manual" hidden><label for="seasonal-theme">Prévia e escolha do tema</label>
      <select id="seasonal-theme">
        <option value="default" style="background:#14221c;color:#fff2dc">Tema normal</option>
        <option value="christmas" style="background:#14251c;color:#f0c966">Natal · verde, vermelho e dourado</option>
        <option value="new-year" style="background:#151c30;color:#f0c96d">Ano Novo · azul e dourado</option>
        <option value="carnival" style="background:#211736;color:#ffd54f">Carnaval · roxo, amarelo e turquesa</option>
        <option value="jukebox" style="background:#09121f;color:#53b9ff">Windows Media Player 9 · Alchemy</option>
        <option value="spectrum" style="background:#090D16;color:#00E5FF">Spectrum · 31 canais em arco-íris</option>
        <option value="explosion" style="background:#100C13;color:#FF6D00">Explosão sonora · subgrave, médios e agudos</option>
      </select><div id="theme-preview" class="theme-preview" aria-label="Prévia das cores do tema normal"><span style="background:#14221c"></span><span style="background:#f3c45b"></span><span style="background:#fff2dc"></span></div>
      <div id="spectrum-colors-settings" hidden><label for="spectrum-colors">Cores das 31 barras</label><input id="spectrum-colors" type="text" maxlength="280" spellcheck="false" autocomplete="off" value="#FF1744, #00E5FF, #FFEA00" aria-describedby="spectrum-colors-help"><small id="spectrum-colors-help">Use de 1 a 31 cores hex, separadas por vírgula. As cores se repetem pelas barras.</small><div id="spectrum-palette-preview" class="spectrum-palette-preview" aria-label="Prévia da paleta"></div></div>
    </div>
  </section>`;
  topbar.insertAdjacentHTML('beforeend', `<div class="settings-menu">
    <button class="settings-toggle" id="settings-toggle" type="button" aria-label="Configura&ccedil;&otilde;es gerais" title="Configura&ccedil;&otilde;es gerais" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Zm9 4.9v-2.6l-2.2-.7a7.2 7.2 0 0 0-.7-1.7l1.1-2-1.9-1.9-2 1.1a7.2 7.2 0 0 0-1.7-.7L13 2.5h-2.6l-.7 2.3a7.2 7.2 0 0 0-1.7.7l-2-1.1-1.9 1.9 1.1 2a7.2 7.2 0 0 0-.7 1.7l-2.3.7v2.6l2.3.7a7.2 7.2 0 0 0 .7 1.7l-1.1 2 1.9 1.9 2-1.1a7.2 7.2 0 0 0 1.7.7l.7 2.3H13l.7-2.3a7.2 7.2 0 0 0 1.7-.7l2 1.1 1.9-1.9-1.1-2a7.2 7.2 0 0 0 .7-1.7l2.2-.7Z"/></svg></button>
    <div class="settings-popover" id="settings-popover" hidden><strong>CONFIGURA&Ccedil;&Otilde;ES GERAIS</strong><div class="settings-switches"><label><input id="remote-can-reorder" type="checkbox"> Permitir que o controle remoto reordene a fila</label><label><input id="remote-can-play" type="checkbox"> Permitir que o controle remoto escolha a m&uacute;sica atual</label></div><p>G&Ecirc;NEROS (SALVOS AUTOMATICAMENTE)</p><div id="genre-options"></div><section class="sensitivity-settings" hidden><p>SENSIBILIDADE DOS VISUALIZADORES</p>${[['alchemy', 'Windows Media Player 9 · Alchemy'], ['spectrum', 'Spectrum · 31 canais'], ['explosion', 'Explosão sonora']].map(([id, label]) => `<div class="sensitivity-control" data-sensitivity-theme="${id === 'alchemy' ? 'jukebox' : id}"><label for="sensitivity-${id}">${label}</label><div><input id="sensitivity-${id}" type="range" min="0.5" max="2.5" step="0.1" value="1" aria-describedby="sensitivity-${id}-value"><output id="sensitivity-${id}-value" for="sensitivity-${id}">1.0×</output><button type="button" data-reset-sensitivity="${id}" aria-label="Restaurar sensibilidade padrão de ${label}">Padrão</button></div></div>`).join('')}</section>${seasonalSettingsMarkup}${shutdownButtonMarkup}<div class="error" id="settings-message" role="status"></div></div>
  </div>`);
  $('#genre-options').addEventListener('change', saveSelectedGenres);
  const sensitivityModes = {alchemy: 'jukebox', spectrum: 'spectrum', explosion: 'explosion'};
  const saveSensitivity = async (id, value) => {
    const mode = sensitivityModes[id];
    visualizerSensitivity[mode] = Number(value);
    updateVisualizerSensitivitySettings(visualizerSensitivity);
    try {
      render(await api('/api/settings', {method: 'POST', body: JSON.stringify({visualizer_sensitivity: visualizerSensitivity})}));
      $('#settings-message').textContent = 'Sensibilidade salva.';
    } catch (error) {
      visualizerSensitivity[mode] = Number(lastState?.settings?.visualizer_sensitivity?.[mode]) || 1;
      updateVisualizerSensitivitySettings(visualizerSensitivity);
      $('#settings-message').textContent = error.message;
    }
  };
  Object.keys(sensitivityModes).forEach((id) => {
    $(`#sensitivity-${id}`).addEventListener('input', (event) => {
      visualizerSensitivity[sensitivityModes[id]] = Number(event.target.value);
      $(`#sensitivity-${id}-value`).value = `${Number(event.target.value).toFixed(1)}×`;
    });
    $(`#sensitivity-${id}`).addEventListener('change', (event) => saveSensitivity(id, event.target.value));
    $(`[data-reset-sensitivity="${id}"]`).addEventListener('click', () => saveSensitivity(id, 1));
  });
  $('#seasonal-auto').addEventListener('change', async (event) => {
    try {
      render(await api('/api/settings', {method: 'POST', body: JSON.stringify({seasonal_auto: event.target.checked})}));
      $('#settings-message').textContent = '';
    } catch (error) {
      event.target.checked = lastState?.settings?.seasonal_auto !== false;
      $('#seasonal-manual').hidden = event.target.checked;
      updateVisualizerSensitivitySettings(visualizerSensitivity);
      $('#settings-message').textContent = error.message;
    }
  });
  $('#seasonal-theme').addEventListener('change', async (event) => {
    renderThemePreview(event.target.value);
    try {
      render(await api('/api/settings', {method: 'POST', body: JSON.stringify({seasonal_theme: event.target.value})}));
      $('#settings-message').textContent = '';
    } catch (error) {
      event.target.value = lastState?.settings?.seasonal_theme || 'default';
      renderThemePreview(event.target.value);
      updateVisualizerSensitivitySettings(visualizerSensitivity);
      $('#settings-message').textContent = error.message;
    }
  });
  $('#spectrum-colors').addEventListener('input', (event) => {
    const colors = normalizeSpectrumColors(event.target.value);
    if (colors) {
      spectrumColors = colors;
      renderSpectrumPalettePreview(colors);
    }
  });
  $('#spectrum-colors').addEventListener('change', async (event) => {
    const colors = normalizeSpectrumColors(event.target.value);
    if (!colors) {
      $('#settings-message').textContent = 'Use de 1 a 31 cores hex válidas, separadas por vírgula.';
      return;
    }
    try {
      render(await api('/api/settings', {method: 'POST', body: JSON.stringify({spectrum_colors: colors.join(',')})}));
      event.target.value = colors.join(', ');
      $('#settings-message').textContent = 'Paleta salva.';
    } catch (error) {
      $('#settings-message').textContent = error.message;
    }
  });
  $('#spectrum-colors').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') event.currentTarget.blur();
  });
  $('#shutdown-server')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (!confirm('Encerrar o servidor e salvar a fila para a próxima vez?')) return;
    if (!confirm('Confirma novamente? O servidor será encerrado para todos os celulares conectados.')) return;
    button.disabled = true;
    button.textContent = 'Salvando a fila...';
    try {
      await api('/api/shutdown', {method: 'POST', body: '{}'});
      button.textContent = 'Fila salva; servidor encerrado.';
    } catch (error) {
      button.disabled = false;
      button.textContent = 'Tentar encerrar novamente';
      $('#settings-message').textContent = error.message;
    }
  });
  $('#settings-toggle').addEventListener('click', async () => {
    unlockAlertAudio();
    const menu = $('#settings-popover');
    menu.hidden = !menu.hidden;
    $('#settings-toggle').setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden && !$('#genre-options').children.length) {
      try {
        const data = await api('/api/genres');
        const selected = lastState?.settings?.selected_genres || Object.keys(data.genres);
        $('#genre-options').innerHTML = Object.entries(data.genres).map(([key, genre]) => `<label><input type="checkbox" value="${key}" ${selected.includes(key) ? 'checked' : ''}>${escapeHtml(genre.label)}</label>`).join('');
      } catch (error) { $('#settings-message').textContent = error.message; }
    }
  });
  document.addEventListener('click', (event) => {
    if (event.target.closest('.settings-menu')) return;
    $('#settings-popover').hidden = true;
    $('#settings-toggle').setAttribute('aria-expanded', 'false');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    $('#settings-popover').hidden = true;
    $('#settings-toggle').setAttribute('aria-expanded', 'false');
  });
  [['remote-can-reorder', 'remote_can_reorder'], ['remote-can-play', 'remote_can_play']].forEach(([id, key]) => {
    $('#' + id).addEventListener('change', async (event) => {
      try { render(await api('/api/settings', {method: 'POST', body: JSON.stringify({[key]: event.target.checked})})); }
      catch (error) { $('#settings-message').textContent = error.message; }
    });
  });
}

function searchResultsMarkup(results) {
  return results.map((item) => `<article class="result"><img src="${item.thumbnail}" alt=""><div class="item-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.channel)}</small></div><button class="add" data-id="${item.id}" data-title="${escapeHtml(item.title)}" data-channel="${escapeHtml(item.channel)}">Adicionar</button></article>`).join('');
}

function moreResultsMarkup(offset) {
  return `<button class="more-results" data-offset="${offset}" type="button">Mais músicas</button>`;
}

function setupPanelSearch() {
  const wrap = $('.queue-wrap');
  if (!wrap) return;
  wrap.insertAdjacentHTML('afterbegin', '<form id="panel-search-form" class="panel-search"><input id="panel-search" autocomplete="off" placeholder="Adicionar música pelo PC..." required><button type="submit">Pesquisar</button></form><div id="panel-results" class="results"></div>');
  $('#panel-search-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = $('#panel-search').value.trim();
    if (!query) return;
    $('#panel-results').innerHTML = '<div class="hint loading">Procurando no YouTube…</div>';
    try {
      const data = await api('/api/search?q=' + encodeURIComponent(query) + '&offset=0&limit=10');
      $('#panel-results').innerHTML = data.results.length ? searchResultsMarkup(data.results) + moreResultsMarkup(data.offset + data.results.length) : '<div class="hint">Nenhum resultado encontrado.</div>';
    } catch (error) { $('#panel-results').innerHTML = `<div class="error">${escapeHtml(error.message)}</div>`; }
  });
  $('#panel-results').addEventListener('click', async (event) => {
    const more = event.target.closest('.more-results');
    if (more) {
      const query = $('#panel-search').value.trim();
      more.disabled = true;
      try {
        const data = await api('/api/search?q=' + encodeURIComponent(query) + '&offset=' + more.dataset.offset + '&limit=10');
        more.outerHTML = data.results.length ? searchResultsMarkup(data.results) + moreResultsMarkup(Number(more.dataset.offset) + data.results.length) : '';
      } catch (error) { more.disabled = false; $('#playback-message').textContent = error.message; }
      return;
    }
    const button = event.target.closest('.add');
    if (!button) return;
    button.disabled = true;
    try { await api('/api/queue', {method: 'POST', body: JSON.stringify({id: button.dataset.id, title: button.dataset.title, channel: button.dataset.channel, added_by: 'Painel'})}); button.textContent = 'Na fila'; refresh(); }
    catch (error) { button.disabled = false; $('#playback-message').textContent = error.message; }
  });
}

document.addEventListener('pointerdown', unlockAlertAudio);
setupGeneralSettings();
const automaticButton = document.querySelector('[data-setting="random_on_empty"]');
if (automaticButton) {
  const label = automaticButton.querySelector('b');
  const description = automaticButton.querySelector('small');
  if (label) label.textContent = 'Automática BR';
  if (description) description.textContent = 'Buscar ao acabar';
}

window.onYouTubeIframeAPIReady = () => {
  ytApiReady = true;
  mountCurrentTrack();
};
const youtubeApi = document.createElement('script');
youtubeApi.src = 'https://www.youtube.com/iframe_api';
document.head.appendChild(youtubeApi);

if ($('#search-form')) {
  $('#search-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = $('#search').value.trim();
    if (!query) return;
    $('#results').innerHTML = '<div class="hint loading">Procurando no YouTube…</div>';
    try {
      const data = await api('/api/search?q=' + encodeURIComponent(query) + '&offset=0&limit=10');
      $('#results').innerHTML = data.results.length
        ? searchResultsMarkup(data.results) + moreResultsMarkup(data.offset + data.results.length)
        : '<div class="hint">Nenhum resultado encontrado.</div>';
    } catch (error) {
      $('#results').innerHTML = `<div class="error">${escapeHtml(error.message)}</div>`;
    }
  });
  $('#results').addEventListener('click', async (event) => {
    const more = event.target.closest('.more-results');
    if (more) {
      const query = $('#search').value.trim();
      more.disabled = true;
      try {
        const data = await api('/api/search?q=' + encodeURIComponent(query) + '&offset=' + more.dataset.offset + '&limit=10');
        more.outerHTML = data.results.length ? searchResultsMarkup(data.results) + moreResultsMarkup(Number(more.dataset.offset) + data.results.length) : '';
      } catch (error) { more.disabled = false; $('#message').textContent = error.message; }
      return;
    }
    const button = event.target.closest('.add');
    if (!button) return;
    button.disabled = true;
    try {
      await api('/api/queue', {method: 'POST', body: JSON.stringify({
        id: button.dataset.id, title: button.dataset.title,
        channel: button.dataset.channel, added_by: 'Celular',
      })});
      button.textContent = 'Adicionada';
      button.classList.add('added');
      refresh();
    } catch (error) {
      $('#message').textContent = error.message;
      button.disabled = false;
    }
  });
  $('#mini-list').addEventListener('click', handleQueueAction);
  refresh();
  setInterval(refresh, 3000);
} else {
  setupPanelSearch();
  setupVideoControls();
  setupAudioVisualizerControl();
  $('#next-btn').onclick = async () => {
    try { render(await api('/api/next', {method: 'POST', body: '{}'})); }
    catch (error) { $('#playback-message').textContent = error.message; }
  };
  $('#prev-btn').onclick = async () => {
    try { render(await api('/api/previous', {method: 'POST', body: '{}'})); }
    catch (error) { $('#playback-message').textContent = error.message; }
  };
  $('#clear-btn').onclick = async () => {
    if (confirm('Limpar toda a fila?')) {
      render(await api('/api/clear', {method: 'POST', body: '{}'}));
    }
  };
  $('#queue').addEventListener('click', async (event) => {
    await handleQueueAction(event);
    const button = event.target.closest('.remove');
    if (!button) return;
    render(await api('/api/remove', {method: 'POST', body: JSON.stringify({index: Number(button.dataset.index)})}));
  });
  setupDesktopDrag();
  document.querySelectorAll('[data-setting]').forEach((button) => {
    button.addEventListener('click', async () => {
      const key = button.dataset.setting;
      try {
        render(await api('/api/settings', {method: 'POST', body: JSON.stringify({[key]: !button.classList.contains('active')})}));
        if (key === 'auto_play' && lastState.settings.auto_play && ytPlayer) ytPlayer.playVideo();
        const message = $('#playback-message');
        if (message) message.textContent = '';
      } catch (error) {
        $('#playback-message').textContent = error.message;
      }
    });
  });
  refresh();
  setInterval(refresh, 3000);
}

async function handleQueueAction(event) {
  const move = event.target.closest('.move-up, .move-down');
  const remove = event.target.closest('.remove');
  if (remove) return;
  try {
    if (move) {
      event.stopPropagation();
      const direction = move.classList.contains('move-up') ? -1 : 1;
      render(await api('/api/move', {method: 'POST', body: JSON.stringify({index: Number(move.dataset.index), direction})}));
      return;
    }
    const item = event.target.closest('[data-select-index]');
    if (item) render(await api('/api/select', {method: 'POST', body: JSON.stringify({index: Number(item.dataset.selectIndex)})}));
  } catch (error) {
    const message = $('#playback-message') || $('#message');
    if (message) message.textContent = error.message;
  }
}

function setupDesktopDrag() {
  if (!$('#queue')) return;
  let draggedIndex = null;
  $('#queue').addEventListener('dragstart', (event) => {
    const item = event.target.closest('.queue-item');
    if (!item) return;
    draggedIndex = Number(item.dataset.selectIndex);
    item.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
  });
  $('#queue').addEventListener('dragend', (event) => event.target.closest('.queue-item')?.classList.remove('dragging'));
  $('#queue').addEventListener('dragover', (event) => {
    if (event.target.closest('.queue-item')) event.preventDefault();
  });
  $('#queue').addEventListener('drop', async (event) => {
    event.preventDefault();
    const target = event.target.closest('.queue-item');
    const targetIndex = target ? Number(target.dataset.selectIndex) : -1;
    if (draggedIndex === null || targetIndex < 0 || draggedIndex === targetIndex) return;
    const direction = targetIndex > draggedIndex ? 1 : -1;
    try {
      let index = draggedIndex;
      while (index !== targetIndex) {
        render(await api('/api/move', {method: 'POST', body: JSON.stringify({index, direction})}));
        index += direction;
      }
    } catch (error) {
      $('#playback-message').textContent = error.message;
    } finally { draggedIndex = null; }
  });
}

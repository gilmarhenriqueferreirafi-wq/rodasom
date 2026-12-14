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
  window.applySeasonalPreferences?.(settings);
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
  }
  mountCurrentTrack();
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
      </select><div id="theme-preview" class="theme-preview" aria-label="Prévia das cores do tema normal"><span style="background:#14221c"></span><span style="background:#f3c45b"></span><span style="background:#fff2dc"></span></div>
    </div>
  </section>`;
  topbar.insertAdjacentHTML('beforeend', `<div class="settings-menu">
    <button class="settings-toggle" id="settings-toggle" type="button" aria-label="Configura&ccedil;&otilde;es gerais" title="Configura&ccedil;&otilde;es gerais" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Zm9 4.9v-2.6l-2.2-.7a7.2 7.2 0 0 0-.7-1.7l1.1-2-1.9-1.9-2 1.1a7.2 7.2 0 0 0-1.7-.7L13 2.5h-2.6l-.7 2.3a7.2 7.2 0 0 0-1.7.7l-2-1.1-1.9 1.9 1.1 2a7.2 7.2 0 0 0-.7 1.7l-2.3.7v2.6l2.3.7a7.2 7.2 0 0 0 .7 1.7l-1.1 2 1.9 1.9 2-1.1a7.2 7.2 0 0 0 1.7.7l.7 2.3H13l.7-2.3a7.2 7.2 0 0 0 1.7-.7l2 1.1 1.9-1.9-1.1-2a7.2 7.2 0 0 0 .7-1.7l2.2-.7Z"/></svg></button>
    <div class="settings-popover" id="settings-popover" hidden><strong>CONFIGURA&Ccedil;&Otilde;ES GERAIS</strong><div class="settings-switches"><label><input id="remote-can-reorder" type="checkbox"> Permitir que o controle remoto reordene a fila</label><label><input id="remote-can-play" type="checkbox"> Permitir que o controle remoto escolha a m&uacute;sica atual</label></div><p>G&Ecirc;NEROS (SALVOS AUTOMATICAMENTE)</p><div id="genre-options"></div>${seasonalSettingsMarkup}${shutdownButtonMarkup}<div class="error" id="settings-message" role="status"></div></div>
  </div>`);
  $('#genre-options').addEventListener('change', saveSelectedGenres);
  $('#seasonal-auto').addEventListener('change', async (event) => {
    try {
      render(await api('/api/settings', {method: 'POST', body: JSON.stringify({seasonal_auto: event.target.checked})}));
      $('#settings-message').textContent = '';
    } catch (error) {
      event.target.checked = lastState?.settings?.seasonal_auto !== false;
      $('#seasonal-manual').hidden = event.target.checked;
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
      $('#settings-message').textContent = error.message;
    }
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

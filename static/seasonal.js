(() => {
  const themes = new Set(['default', 'christmas', 'new-year', 'carnival', 'jukebox', 'spectrum', 'explosion']);
  const seasonalMarks = {
    christmas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#82a981" d="m12 5-6 6h3l-4 4h4l-3 4h12l-3-4h4l-4-4h3L12 5Z"/><path fill="var(--season-detail)" d="m12 1 1.1 2.7L16 5l-2.9 1.1L12 9l-1.1-2.9L8 5l2.9-1.3L12 1Z"/><path fill="#df6651" d="M8.5 13.4h1.7v1.7H8.5zm5.3 2.3h1.7v1.7h-1.7z"/><path fill="var(--season-detail)" d="M10.5 19h3v3h-3z"/></svg>',
    'new-year': '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="var(--season-detail)" stroke-linecap="round" stroke-width="1.5"><path d="M8 2v4M8 14v4M2 8h4m4 0h4M3.8 3.8l2.8 2.8m2.8 2.8 2.8 2.8M12.2 3.8 9.4 6.6m-2.8 2.8-2.8 2.8"/><path d="M18 2v2m-3 3h2m3 0h2m-3 3v2m-2.1-9.1 1.4 1.4m2.4 2.4 1.4 1.4m0-5.2-1.4 1.4m-2.4 2.4-1.4 1.4"/></g><circle cx="8" cy="8" r="1.5" fill="#df6651"/><circle cx="18" cy="7" r="1.1" fill="#91d1bd"/></svg>',
    carnival: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="var(--season-detail)" d="m3 2 4 1-2 5-4-2zm11 0h4l-1 6h-4zm7 7 2 4-6 2-2-4zM2 15l5-2 2 5-5 3zm11 2 4-1 2 6h-4z"/><path fill="#ff8271" d="M9 3h2v4H9zm9 9h4v2h-4zM9 17h2v5H9zM2 9h4v2H2z"/><circle cx="12" cy="12" r="2.2" fill="var(--accent)"/></svg>',
  };
  let settings = null;
  let midnightTimer;
  let appliedTheme = null;
  let currentTrack = null;
  let lastJukeboxTrackKey = null;
  let jukeboxPaletteIndex = -1;

  function updateJukeboxPalette() {
    const palettes = ['classic', 'teal', 'berry', 'sunset', 'blue', 'lime'];
    const key = currentTrack?.id || currentTrack?.title || '';
    if (key === lastJukeboxTrackKey) return;
    lastJukeboxTrackKey = key;
    let hash = 0;
    for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    jukeboxPaletteIndex = key ? hash % palettes.length : 0;
    if (jukeboxPaletteIndex === Number(document.documentElement.dataset.jukeboxPaletteIndex)) {
      jukeboxPaletteIndex = (jukeboxPaletteIndex + 1) % palettes.length;
    }
    document.documentElement.dataset.jukeboxPaletteIndex = String(jukeboxPaletteIndex);
    document.documentElement.dataset.jukeboxPalette = palettes[jukeboxPaletteIndex];
  }

  function automaticTheme(now) {
    const month = now.getMonth();
    const day = now.getDate();
    if (month === 1 && day >= 4 && day <= 11) return 'carnival';
    if (month === 11 && day >= 23 && day <= 29) return 'christmas';
    if ((month === 11 && day >= 30) || (month === 0 && day === 1)) return 'new-year';
    return 'default';
  }

  function applyTheme() {
    clearTimeout(midnightTimer);
    const now = new Date();
    const theme = settings?.seasonal_auto === false
      ? (themes.has(settings.seasonal_theme) ? settings.seasonal_theme : 'default')
      : automaticTheme(now);
    if (theme === 'jukebox') updateJukeboxPalette();
    if (theme !== appliedTheme) {
      appliedTheme = theme;
      const brand = document.querySelector('.brand');
      let tag = brand?.querySelector('.seasonal-tag');

      if (theme === 'default') {
        delete document.documentElement.dataset.season;
        tag?.remove();
      } else {
        document.documentElement.dataset.season = theme;
        if (theme === 'jukebox' || theme === 'spectrum' || theme === 'explosion') {
          document.querySelector('.seasonal-scene')?.remove();
        } else {
          let scene = document.querySelector('.seasonal-scene');
          if (!scene) {
            scene = document.createElement('div');
            scene.className = 'seasonal-scene';
            scene.setAttribute('aria-hidden', 'true');
            document.body.prepend(scene);
          }
          scene.innerHTML = `<img src="/static/assets/${theme}-scene.svg" alt="">`;
        }
        if (!tag && brand) {
          tag = document.createElement('span');
          tag.className = 'seasonal-tag';
          brand.append(tag);
        }
        if (tag) {
          const label = {christmas: 'NATAL', 'new-year': 'ANO NOVO', carnival: 'CARNAVAL', jukebox: 'WMP 9', spectrum: 'SPECTRUM 31', explosion: 'EXPLOSÃO'}[theme];
          tag.innerHTML = theme === 'jukebox'
            ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="16" rx="2" fill="none" stroke="var(--season-detail)" stroke-width="1.5"/><path d="m10 8 6 4-6 4z" fill="var(--accent)"/><path d="M7 6h10M7 18h10" stroke="var(--season-detail)" stroke-width="1.2"/></svg><span>WMP 9</span>'
            : theme === 'spectrum'
              ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h2v8H3zm4-6h2v14H7zm4 3h2v11h-2zm4-6h2v17h-2zm4 5h2v12h-2z" fill="#FF1744"/><path d="M7 6h2v14H7zm4 3h2v11h-2zm4-6h2v17h-2z" fill="#00E5FF"/></svg><span>SPECTRUM 31</span>'
              : theme === 'explosion'
                ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v7m0 6v7M2 12h7m6 0h7M4.9 4.9l4.8 4.8m4.6 4.6 4.8 4.8m0-14.2-4.8 4.8m-4.6 4.6-4.8 4.8" fill="none" stroke="#FF6D00" stroke-linecap="round" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="#00E5FF"/></svg><span>EXPLOSÃO</span>'
            : `${seasonalMarks[theme]}<span>${label}</span>`;
          tag.setAttribute('aria-label', `Tema de ${label.toLowerCase()}`);
        }
      }
      if (theme === 'default') document.querySelector('.seasonal-scene')?.remove();
      if (theme !== 'jukebox') {
        delete document.documentElement.dataset.jukeboxPalette;
        delete document.documentElement.dataset.jukeboxPaletteIndex;
        lastJukeboxTrackKey = null;
        jukeboxPaletteIndex = -1;
      }
    }

    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    midnightTimer = setTimeout(applyTheme, nextMidnight.getTime() - now.getTime() + 50);
  }

  async function refreshSettings() {
    try {
      const response = await fetch('/api/state', {cache: 'no-store'});
      if (response.ok) {
        const state = await response.json();
        window.applySeasonalPreferences(state.settings || {}, state.queue?.[state.current]);
      }
    } catch (_) { /* The date-based theme still works if the local server is offline. */ }
  }

  window.applySeasonalPreferences = (nextSettings, track = null) => {
    settings = nextSettings;
    currentTrack = track;
    applyTheme();
  };

  applyTheme();
  refreshSettings();
  if (document.body.classList.contains('connect')) setInterval(refreshSettings, 30000);
  window.addEventListener('focus', refreshSettings);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshSettings();
  });
})();

(() => {
  const themes = new Set(['default', 'jukebox', 'spectrum', 'explosion']);
  let settings = null;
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

  function applyTheme() {
    const theme = settings?.visualizer_auto_start === true && themes.has(settings.seasonal_theme)
      ? settings.seasonal_theme
      : 'default';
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
        if (!tag && brand) {
          tag = document.createElement('span');
          tag.className = 'seasonal-tag';
          brand.append(tag);
        }
        if (tag) {
          const label = {jukebox: 'WMP 9', spectrum: 'Spectrum 31', explosion: 'Explosão'}[theme];
          tag.innerHTML = theme === 'jukebox'
            ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="16" rx="2" fill="none" stroke="var(--season-detail)" stroke-width="1.5"/><path d="m10 8 6 4-6 4z" fill="var(--accent)"/><path d="M7 6h10M7 18h10" stroke="var(--season-detail)" stroke-width="1.2"/></svg><span>WMP 9</span>'
            : theme === 'spectrum'
              ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h2v8H3zm4-6h2v14H7zm4 3h2v11h-2zm4-6h2v17h-2zm4 5h2v12h-2z" fill="#FF1744"/><path d="M7 6h2v14H7zm4 3h2v11h-2zm4-6h2v17h-2z" fill="#00E5FF"/></svg><span>Spectrum 31</span>'
              : theme === 'explosion'
                ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v7m0 6v7M2 12h7m6 0h7M4.9 4.9l4.8 4.8m4.6 4.6 4.8 4.8m0-14.2-4.8 4.8m-4.6 4.6-4.8 4.8" fill="none" stroke="#FF6D00" stroke-linecap="round" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="#00E5FF"/></svg><span>Explosão</span>'
            : '<span>Explosão</span>';
          tag.setAttribute('aria-label', `Tema de ${label.toLowerCase()}`);
        }
      }
      if (theme !== 'jukebox') {
        delete document.documentElement.dataset.jukeboxPalette;
        delete document.documentElement.dataset.jukeboxPaletteIndex;
        lastJukeboxTrackKey = null;
        jukeboxPaletteIndex = -1;
      }
    }

  }

  async function refreshSettings() {
    try {
      const response = await fetch('/api/state', {cache: 'no-store'});
      if (response.ok) {
        const state = await response.json();
        window.applySeasonalPreferences(state.settings || {}, state.queue?.[state.current]);
      }
    } catch (_) { /* The default theme remains available if the local server is offline. */ }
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

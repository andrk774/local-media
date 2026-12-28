export function resumePosition(saved, duration) {
  const position = Number(saved?.position);
  return Number.isFinite(duration) && duration > 0 && Number.isFinite(position) && position > 0 && position < duration - 3 ? position : 0;
}

export function toVtt(text) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (normalized.startsWith('WEBVTT')) return normalized;
  if (!/\d{2}:\d{2}:\d{2},\d{3}\s+-->\s+\d{2}:\d{2}:\d{2},\d{3}/.test(normalized)) throw Error('Выберите файл субтитров VTT или SRT в UTF-8.');
  return 'WEBVTT\n\n' + normalized.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}

export function playbackHistory(storage) {
  const name = 'local-media-playback-v1';
  function load() {
    try {
      const value = JSON.parse(storage.getItem(name) || '{}');
      if (!value || Array.isArray(value) || typeof value !== 'object') return {};
      return Object.fromEntries(Object.entries(value).filter(([, item]) => item &&
        Number.isFinite(item.position) && item.position >= 0 && Number.isFinite(item.duration) && item.duration > 0 && Number.isFinite(item.updatedAt)));
    } catch { return {}; }
  }
  return {
    read: key => load()[key],
    save(key, position, duration) {
      if (!key || !Number.isFinite(position) || position < 0 || !Number.isFinite(duration) || duration <= 0) return;
      try {
        const entries = load(); entries[key] = { position, duration, updatedAt: Date.now() };
        storage.setItem(name, JSON.stringify(Object.fromEntries(Object.entries(entries).sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, 200))));
      } catch { /* Playback remains available with storage disabled/full. */ }
    },
  };
}

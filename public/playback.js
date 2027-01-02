import { resumePosition, toVtt, playbackHistory } from './playback-state.js';

export function createLocalPlayer(api) {
  const make = (tag, text) => { const node = document.createElement(tag); if (text) node.textContent = text; return node; };
  const dialog = make('dialog'); dialog.className = 'local-player'; dialog.setAttribute('aria-labelledby', 'local-player-title');
  const header = make('div'); header.className = 'section-head';
  const title = make('h2', 'Просмотр файла'); title.id = 'local-player-title';
  const close = make('button', 'Закрыть'); close.setAttribute('aria-label', 'Закрыть плеер');
  header.append(title, close);
  const video = make('video'); video.controls = true; video.preload = 'metadata'; video.playsInline = true; video.autoplay = false;
  const status = make('p'); status.setAttribute('role', 'status');
  const files = make('select'); files.setAttribute('aria-label', 'Сохранённый файл');
  const audio = make('select'); audio.setAttribute('aria-label', 'Звуковая дорожка');
  const subtitles = make('select'); subtitles.setAttribute('aria-label', 'Субтитры');
  const subtitleLabel = make('label', 'Добавить субтитры с ПК');
  const subtitleFile = make('input'); subtitleFile.type = 'file'; subtitleFile.accept = '.srt,.vtt'; subtitleLabel.append(subtitleFile);
  const reset = make('button', 'Сначала');
  const limitNote = make('p'); limitNote.className = 'hint'; limitNote.hidden = true;
  const note = make('p', 'Файлы воспроизводятся с вашего ПК. Дорожки доступны, если их поддерживает браузер. Для остальных форматов используйте внешний плеер.'); note.className = 'hint';
  const controls = make('div'); controls.className = 'local-player-controls'; controls.append(files, audio, subtitles, subtitleLabel, reset);
  dialog.append(header, video, controls, status, limitNote, note); document.body.append(dialog);
  let store; try { store = localStorage; } catch { store = { getItem: () => null, setItem() {} }; }
  const history = playbackHistory(store);
  let selected, listing = [], generation = 0, subtitleGeneration = 0, blob, origin, jobId, lastSave = 0;
  function save() { if (selected) history.save(selected.key, video.currentTime, video.duration); }
  function releaseSubtitle() { subtitleGeneration++; if (blob) URL.revokeObjectURL(blob); blob = null; video.querySelectorAll('track').forEach(track => track.remove()); }
  function closePlayer() {
    generation++; save(); video.pause(); video.removeAttribute('src'); video.load(); releaseSubtitle(); selected = null;
    if (dialog.open) dialog.close();
    (origin?.isConnected ? origin : document.getElementById('job-' + jobId))?.focus();
  }
  close.onclick = closePlayer; dialog.addEventListener('cancel', event => { event.preventDefault(); closePlayer(); });
  function trackOptions() {
    audio.replaceChildren();
    Array.from(video.audioTracks || []).forEach((track, i) => audio.add(new Option(track.label || track.language || `Звук ${i + 1}`, String(i), false, track.enabled)));
    audio.hidden = audio.options.length < 2;
    subtitles.replaceChildren(new Option('Субтитры выключены', '-1'));
    Array.from(video.textTracks || []).forEach((track, i) => subtitles.add(new Option(track.label || track.language || `Субтитры ${i + 1}`, String(i), false, track.mode === 'showing')));
    subtitles.hidden = subtitles.options.length === 1;
  }
  audio.onchange = () => Array.from(video.audioTracks || []).forEach((track, i) => { track.enabled = i === Number(audio.value); });
  subtitles.onchange = () => Array.from(video.textTracks || []).forEach((track, i) => { track.mode = i === Number(subtitles.value) ? 'showing' : 'disabled'; });
  video.textTracks?.addEventListener('addtrack', trackOptions); video.audioTracks?.addEventListener('addtrack', trackOptions);
  function select(index) {
    save(); video.pause(); releaseSubtitle(); selected = listing[index]; lastSave = 0;
    if (!selected) return;
    video.src = selected.url; video.load(); title.textContent = selected.name; status.textContent = 'Читаю файл…'; subtitleFile.value = ''; trackOptions();
  }
  files.onchange = () => select(Number(files.value));
  reset.onclick = () => { video.currentTime = 0; save(); status.textContent = 'Позиция сброшена.'; };
  video.addEventListener('loadedmetadata', () => {
    if (!selected) return;
    const position = resumePosition(history.read(selected.key), video.duration);
    if (position) video.currentTime = position;
    status.textContent = position ? 'Позиция восстановлена. Нажмите воспроизведение.' : 'Нажмите воспроизведение.';
    trackOptions();
  });
  video.addEventListener('error', () => { if (selected) status.textContent = 'Не удалось воспроизвести файл. Браузер может не поддерживать формат или дорожку. Откройте папку и попробуйте внешний плеер.'; });
  video.addEventListener('timeupdate', () => { if (Date.now() - lastSave > 5000) { save(); lastSave = Date.now(); } });
  video.addEventListener('pause', save); video.addEventListener('ended', save); window.addEventListener('pagehide', save);
  subtitleFile.onchange = async () => {
    const file = subtitleFile.files[0], current = selected, version = generation, subtitleVersion = ++subtitleGeneration;
    if (!file || !selected) return;
    try {
      if (file.size > 2 * 1024 * 1024) throw Error('Для субтитров выберите файл до 2 МБ.');
      const text = toVtt(await file.text());
      if (current !== selected || version !== generation || subtitleVersion !== subtitleGeneration || !dialog.open) return;
      releaseSubtitle(); blob = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
      const track = make('track'); track.kind = 'subtitles'; track.label = file.name; track.srclang = 'und'; track.src = blob; track.default = true;
      track.addEventListener('load', () => { if (current !== selected || track.parentNode !== video) return; track.track.mode = 'showing'; trackOptions(); });
      video.append(track); status.textContent = 'Субтитры добавлены локально.';
    } catch (error) { if (current === selected && version === generation && subtitleVersion === subtitleGeneration && dialog.open) status.textContent = error.message; }
  };
  return {
    async open(id, trigger) {
      if (dialog.open) closePlayer();
      limitNote.hidden = true;
      const version = ++generation; origin = trigger; jobId = id; title.textContent = 'Просмотр файла'; status.textContent = 'Подготавливаю файл…'; files.replaceChildren(); dialog.showModal();
      try {
        const data = await api('playback', { id });
        if (version !== generation || !dialog.open) return;
        if (data.truncated) {
          limitNote.textContent = `В списке первые ${data.files.length} медиафайлов. Остальные можно открыть из папки.`;
          limitNote.hidden = false;
        }
        listing = data.files; listing.forEach((file, i) => files.add(new Option(file.name, String(i)))); files.hidden = listing.length < 2; select(0);
      } catch (error) { if (version === generation && dialog.open) status.textContent = error.message; }
    },
  };
}

import { open, realpath, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const MAX_PLAYBACK_FILES = 100;
const types = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };
const problem = (message, status = 400) => Object.assign(Error(message), { status });
const fingerprint = info => `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}`;

// Capabilities identify existing local history entries, never arbitrary URL paths.
export function createPlaybackLibrary(findJob, now = Date.now) {
  const tickets = new Map();
  async function resolve(id, index) {
    const job = findJob(id);
    if (!job || job.status !== 'done' || !Number.isInteger(index) || index < 0 || !Array.isArray(job.files) || index >= job.files.length) throw problem('Выберите сохранённый файл из истории.');
    if (!path.isAbsolute(job.folder) || !path.isAbsolute(job.files[index])) throw problem('Некорректный путь файла.');
    let folder, file, info;
    try { folder = await realpath(job.folder); file = await realpath(job.files[index]); info = await stat(file); }
    catch { throw problem('Файл недоступен. Возможно, его переместили или удалили.'); }
    const relative = path.relative(folder, file);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw problem('Файл находится вне папки этого задания.');
    const type = types[path.extname(file).toLowerCase()];
    if (!info.isFile() || !info.size || !type) throw problem('Этот файл нельзя открыть в видеоплеере.');
    return { file, type, info };
  }
  async function describe(id) {
    const job = findJob(id);
    if (!job || job.status !== 'done' || !Array.isArray(job.files) || !job.files.length) throw problem('Выберите сохранённый файл из истории.');
    for (const [key, value] of tickets) if (value.expires < now()) tickets.delete(key);
    const files = [];
    let truncated = false;
    for (let index = 0; index < job.files.length; index++) {
      const name = job.files[index];
      if (typeof name !== 'string' || !types[path.extname(name).toLowerCase()]) continue;
      if (files.length === MAX_PLAYBACK_FILES) { truncated = true; break; }
      const { file, type, info } = await resolve(id, index);
      while (tickets.size >= 256) tickets.delete(tickets.keys().next().value);
      const ticket = randomBytes(24).toString('hex');
      tickets.set(ticket, { id, index, file, fingerprint: fingerprint(info), expires: now() + 12 * 60 * 60 * 1000 });
      files.push({ key: `${id}:${index}:${info.size}:${info.mtimeMs}`, name: path.basename(file), type, size: info.size, url: '/local-media/' + ticket });
    }
    if (!files.length) throw problem('Нет поддерживаемых медиафайлов. Откройте папку и используйте внешний плеер.');
    return { title: job.title, files, truncated };
  }
  async function serve(req, res, url) {
    const ticket = tickets.get(url.pathname.slice('/local-media/'.length));
    if (!ticket || ticket.expires < now()) { res.writeHead(404); res.end(); return; }
    let handle;
    try {
      const media = await resolve(ticket.id, ticket.index);
      if (media.file !== ticket.file || fingerprint(media.info) !== ticket.fingerprint) throw problem('Файл изменился. Откройте его заново.', 409);
      handle = await open(media.file, 'r');
      const current = await handle.stat();
      if (fingerprint(current) !== ticket.fingerprint) throw problem('Файл изменился. Откройте его заново.', 409);
      const size = current.size;
      let start = 0, end = size - 1;
      const headers = { 'Content-Type': media.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' };
      if (req.headers.range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        if (!match || (!match[1] && !match[2])) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
        if (!match[1]) { const suffix = Number(match[2]); start = Math.max(0, size - suffix); if (suffix < 1) start = size; }
        else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      }
      res.writeHead(req.headers.range ? 206 : 200, { ...headers, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') res.end();
      else await pipeline(handle.createReadStream({ start, end, autoClose: false }), res);
    } catch (error) {
      if (!res.headersSent) { res.writeHead(error.status || 400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(error.message); }
      else res.destroy();
    } finally { await handle?.close(); }
  }
  return { describe, serve };
}

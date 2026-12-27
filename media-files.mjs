import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const probe=fileURLToPath(new URL('./bin/ffprobe.exe',import.meta.url));
const execute=promisify(execFile);

async function hasMedia(file,quality,signal){
  try {
    const {stdout}=await execute(probe,[
      '-v','error','-protocol_whitelist','file','-show_entries',
      'format=duration:stream=codec_type,codec_name:stream_disposition=attached_pic','-of','json','-i',file
    ],{windowsHide:true,timeout:20000,signal});
    const {streams=[],format}=JSON.parse(stdout);
    const audio=streams.some(s=>s.codec_type==='audio'&&s.codec_name);
    const video=streams.some(s=>s.codec_type==='video'&&s.codec_name&&!s.disposition?.attached_pic);
    if(format?.duration!==undefined && !(Number(format.duration)>0))return false;
    return quality==='mp3'?audio:video||(quality==='best'&&audio);
  } catch(e) {
    if(typeof e.code==='number'&&!e.killed)return false;
    throw e;
  }
}

// Only inspect paths reported by the local downloader and kept in history.
// Size alone cannot detect replacements of equal length.
export async function inspectFiles(job,signal){
  const files=job.files||[], previous=job.checksums;
  if(!files.length)return {reason:'Файл не найден'};
  const checksums=[];
  for(const [i,file] of files.entries()){
    let handle;
    try {
      handle=await open(file,'r');
      const before=await handle.stat();
      const known=previous?.[i];
      if(!before.isFile()||!before.size)return {reason:'Файл пуст или недоступен'};
      if(known&&before.size!==known.size)return {reason:'Изменился размер файла'};
      if(!known&&!await hasMedia(file,job.quality,signal))return {reason:'Не удалось прочитать медиаданные'};
      const hash=createHash('sha256');
      const stream=handle.createReadStream({autoClose:false,highWaterMark:1024*1024,signal});
      for await(const chunk of stream)hash.update(chunk);
      const sha256=hash.digest('hex');
      const after=await handle.stat();
      if(before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw Error('Файл меняется во время проверки. Попробуйте позже.');
      if(known&&known.sha256!==sha256)return {reason:'Контрольная сумма изменилась'};
      checksums.push({size:before.size,sha256});
    } catch(e) {
      if(!handle&&e.code==='ENOENT')return {reason:'Файл не найден'};
      if(e.name==='AbortError')throw e;
      throw Error('Не удалось проверить файл. Проверьте доступ к папке и наличие ffprobe.');
    } finally {await handle?.close();}
  }
  return {checksums};
}

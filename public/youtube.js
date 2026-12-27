import {siteVideo,watchLink} from '../chrome-extension/platforms.js';
export {watchLink,siteVideo} from '../chrome-extension/platforms.js';

// Split before URL parsing: new URL() turns spaces into %20 and removes tabs.
// Preserve spaces within a path and nested addresses inside query parameters.
export function splitLinks(raw){
  if(typeof raw!=='string')throw Error('Нужна ссылка HTTP или HTTPS без пароля');
  return raw.split(/[\r\n\u2028\u2029]+|(?<=\s)(?=[a-z][a-z\d+.-]*:\/\/)/i)
    .map(s=>s.trim()).filter(Boolean);
}

// Old versions saved the raw input as the title and one encoded URL. Only
// identify the first video if the record is unambiguous. Never auto-enqueue.
export function originalVideo(job){
  if(typeof job.title!=='string'||!job.url?.includes('%20'))return null;
  const list=splitLinks(job.title);
  if(list.length<2||!list.every(watchLink)||new URL(job.title).href!==job.url)return null;
  return list[0];
}

export function fromHelper(hash){
  const fields=new URLSearchParams(hash.slice(1));
  const key=fields.has('video')?'video':'youtube';
  if([...fields.keys()].some(k=>k!==key&&k!=='quality')||
     fields.getAll(key).length!==1||fields.getAll('quality').length>1)return null;
  const quality=fields.get('quality')??'best';
  if(!['best','mp4-360','mp4-480','mp4-720','mp4-1080','mp4-1440','mp4-2160'].includes(quality))return null;
  const value=fields.get(key);
  if(key==='video'){
    const entry=siteVideo(value);
    return entry?{url:entry.url,quality}:null;
  }
  return /^[\w-]{11}$/.test(value)?{url:'https://www.youtube.com/watch?v='+value,quality}:null;
}

export function validURL(raw){const u=new URL(raw);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw Error('Нужна ссылка HTTP или HTTPS без пароля');return u.href;}
export function options(quality) {
  const mp4=typeof quality==='string'&&/^mp4-([1-9][0-9]{2,3})$/.exec(quality);
  if(mp4&&+mp4[1]>=144&&+mp4[1]<=8640){
    const bound='[height<=?'+mp4[1]+']';
    const formats='bv*'+bound+'[ext=mp4]+ba[ext=m4a]/b'+bound+'[ext=mp4]/bv*'+bound+'+ba/b'+bound;
    return ['-f',formats,'--merge-output-format','mp4','--remux-video','mp4'];
  }
  if(!['best','1080','720','480','mp3'].includes(quality))throw Error('Неизвестное качество');
  if(quality==='mp3')return ['-f','bestaudio/best','-x','--audio-format','mp3','--audio-quality','0'];
  return ['-f',quality==='best'?'bv*+ba/b':'bv*[height<=?'+quality+']+ba/b[height<=?'+quality+']','--merge-output-format','mkv'];
}

// yt-dlp lists sources from lower to higher preference. Pick one representative
// per height, favouring MP4 and M4A as in options(). Never expose stream URLs.
export function mediaVariants(formats) {
  if(!Array.isArray(formats))return [];
  const available=formats.filter(f=>f&&!f.has_drm);
  const audio=available.filter(f=>f.vcodec==='none'&&f.acodec&&f.acodec!=='none');
  const m4a=audio.findLast(f=>f.ext==='m4a');
  const positive=n=>Number.isFinite(n)&&n>0?n:null;
  const size=f=>positive(f?.filesize)??positive(f?.filesize_approx);
  const choices=new Map();
  for(const video of available){
    const h=video.height;
    if(!Number.isInteger(h)||h<144||h>8640||video.vcodec==='none')continue;
    const separate=video.acodec==='none';
    const preferMP4=video.ext==='mp4'&&(!separate||!!m4a);
    if(choices.get(h)?.preferMP4&&!preferMP4)continue;
    const track=preferMP4?m4a:audio.at(-1);
    const source=size(video);
    const bytes=separate?(source&&size(track)?source+size(track):null):source;
    choices.set(h,{preferMP4,detail:{height:h,width:positive(video.width),fps:positive(video.fps),bytes}});
  }
  return [...choices.values()].map(c=>c.detail).sort((a,b)=>b.height-a.height);
}

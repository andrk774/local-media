export function watchLink(raw) {
  let u;
  try { u=new URL(raw); } catch { return null; }
  if (!['http:','https:'].includes(u.protocol)||u.username||u.password||u.port) return null;
  let id;
  if (u.hostname==='youtu.be') id=u.pathname.slice(1);
  if (['www.youtube.com','youtube.com','m.youtube.com','music.youtube.com'].includes(u.hostname)) {
    id=u.pathname==='/watch'?u.searchParams.get('v'):u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1];
  }
  return id && /^[\w-]{11}$/.test(id)?'https://www.youtube.com/watch?v='+id:null;
}

// Only public, individual video page shapes. Never forward tab queries or fragments.
const pages=[
  ['VK Видео', /^(?:m\.|www\.)?(?:vk\.com|vk\.ru|vkvideo\.ru)$/, /^\/(?:video|clip)-?\d+_\d+\/?$/],
  ['Instagram', /^(?:www\.)?instagram\.com$/, /^\/(?:p|reel|reels|tv)\/[\w-]+\/?$/],
  ['TikTok', /^(?:www\.|m\.)?tiktok\.com$/, /^\/@[\w.-]+\/video\/\d+\/?$/],
  ['RUTUBE', /^(?:www\.)?rutube\.ru$/, /^\/(?:video|shorts)\/[a-f0-9]{32}\/?$/i],
  ['ОК', /^(?:www\.|m\.)?ok\.ru$/, /^\/video\/\d+\/?$/],
  ['Vimeo', /^(?:www\.)?vimeo\.com$/, /^\/\d+\/?$/],
  ['Dailymotion', /^(?:www\.)?dailymotion\.com$/, /^\/video\/[a-z0-9]+\/?$/i]
];

export function siteVideo(raw){
  let u;
  try{u=new URL(raw);}catch{return null;}
  if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
  const page=pages.find(([,domain,video])=>domain.test(u.hostname)&&video.test(u.pathname));
  return page?{site:page[0],url:u.origin+u.pathname}:null;
}

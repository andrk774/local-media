import {siteVideo,watchLink} from './platforms.js';

const site=document.querySelector('#site');
const notice=document.querySelector('#notice');
const transfer=document.querySelector('#transfer');
const quality=document.querySelector('#quality');
const [tab]=await chrome.tabs.query({active:true,currentWindow:true}).catch(()=>[]);
const youtube=watchLink(tab?.url);
const video=siteVideo(tab?.url);
if(youtube||video){
  const id=youtube&&new URL(youtube).searchParams.get('v');
  site.textContent=video?.site||'YouTube';
  notice.textContent=video?.url||youtube;
  quality.disabled=transfer.disabled=false;
  transfer.onclick=()=>{
    const hash=new URLSearchParams(id?{youtube:id}:{video:video.url});
    hash.set('quality',quality.value);
    window.open('http://127.0.0.1:8765/#'+hash,'_blank','noopener,noreferrer');
  };
}else{
  site.textContent='Откройте отдельный ролик';
  notice.textContent='Подойдут YouTube, VK Видео, Instagram, TikTok, RUTUBE, ОК, Vimeo и Dailymotion. Для других сайтов вставьте ссылку в приложение вручную.';
}

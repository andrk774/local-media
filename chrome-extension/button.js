// No access to the app's API. Send only the visible video id and selected limit.
(() => {
  function currentId() {
    const url=new URL(location.href);
    const id=url.pathname==='/watch'?url.searchParams.get('v'):
      url.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})\/?$/)?.[1];
    return id&&/^[\w-]{11}$/.test(id)?id:null;
  }

  const host=document.createElement('local-media-video');
  const root=host.attachShadow({mode:'closed'});
  const style=document.createElement('style');
  style.textContent=`
    :host{display:inline-flex;align-self:center;flex:0 1 auto;max-width:100%;min-width:0;margin:6px 8px 6px 0;vertical-align:middle}
    :host([floating]){position:fixed;bottom:24px;left:16px;z-index:2100;margin:0;max-width:calc(100vw - 32px)}
    .bar{display:inline-flex;align-items:stretch;min-width:0;border-radius:20px;overflow:hidden;color:var(--yt-spec-text-primary,#14343b);background:var(--yt-spec-badge-chip-background,#e8f4f1)}
    :host([floating]) .bar{background:#086b60;color:#fff;box-shadow:0 2px 8px #00192538}
    button,select{cursor:pointer;box-sizing:border-box;font:600 13px/20px "Segoe UI",sans-serif;border:0;background:transparent;color:inherit;padding:8px 12px}
    button{padding-left:15px;white-space:nowrap}
    select{min-width:0;max-width:125px;border-left:1px solid #8886;padding-left:7px}
    option{background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#14343b)}
    button:hover,select:hover{background:var(--yt-spec-10-percent-layer,#8883)}
    button:focus-visible,select:focus-visible{outline:2px solid currentColor;outline-offset:-4px}
    @media(max-width:480px){:host([floating]){bottom:85px;left:10px}button,select{font-size:12px;padding:7px 9px}}
  `;
  const bar=document.createElement('div');
  bar.className='bar';
  const button=document.createElement('button');
  button.type='button';
  button.textContent='↓ Скачать';
  button.title='Открыть в «Медиа Локально» на этом компьютере';
  const select=document.createElement('select');
  select.setAttribute('aria-label','Предел качества видео');
  select.add(new Option('Лучшее','best'));
  for(const height of [2160,1440,1080,720,480,360])select.add(new Option('MP4 '+height+'p','mp4-'+height));
  button.addEventListener('click',event=>{
    if(!event.isTrusted)return;
    const id=currentId();
    if(!id)return;
    event.stopPropagation();
    const hash=new URLSearchParams({youtube:id,quality:select.value});
    window.open('http://127.0.0.1:8765/#'+hash,'_blank','noopener,noreferrer');
  });
  bar.append(button,select);
  root.append(style,bar);
  function render() {
    if(!currentId()||document.fullscreenElement){host.remove();return;}
    const sidebar=location.pathname.startsWith('/shorts/');
    const target=sidebar?null:document.querySelector('ytd-watch-metadata #actions, #above-the-fold #actions, ytm-watch-metadata #actions');
    const parent=target||document.body;
    if(!parent)return;
    host.toggleAttribute('floating',!target);
    if(host.parentElement!==parent)parent.prepend(host);
  }
  // YouTube replaces both the URL and action bar without reloading the document.
  document.addEventListener('yt-navigate-finish',render);
  document.addEventListener('fullscreenchange',render);
  window.addEventListener('popstate',render);
  let pending;
  new MutationObserver(()=>{
    if(!pending)pending=setTimeout(()=>{pending=null;render();},400);
  }).observe(document.documentElement,{childList:true,subtree:true});
  render();
})();

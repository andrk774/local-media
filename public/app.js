import {watchLink,fromHelper,siteVideo,splitLinks,originalVideo} from './youtube.js';
import {createLocalPlayer} from './playback.js';
const localPlayer=createLocalPlayer(api);
const $=id=>document.getElementById(id);let state,items=[],polling=false,stopped=false;
function message(s,bad=false){$('message').textContent=s;$('message').className=bad?'bad':'';}
function watchAnchor(url){
  const a=el('a','Открыть на YouTube ↗','watch-link');
  a.href=url;a.target='_blank';a.rel='noopener noreferrer';
  return a;
}
function showFailure(e){
  message(e.message,true);
  if(e.watchUrl)$('message').append(' Для входа из очереди нажмите «Скачать ссылки». ',watchAnchor(e.watchUrl));
}
async function retryWithFile(j){
  const ok=confirm('Понадобится отдельный файл cookies.txt в формате Netscape только для вашего YouTube. Используйте рабочую копию. yt-dlp может обновить выбранный файл. Вход применяется к одной попытке. YouTube может ограничить аккаунт. Продолжить?');
  if(!ok)return;
  message('Выберите рабочую копию файла в окне Windows. Для отмены нажмите Esc.');
  const result=await api('job',{id:j.id,action:'youtube-retry'});
  message(result.cancelled?'Выбор отменён. Задание сохранено.':'Запущена одна попытка с выбранным файлом.');
}
function chromeControls(j){
  const section=el('div',undefined,'chrome-login');
  const note=el('div','Уже вошли в YouTube? Закройте отдельное окно Chrome для «Медиа Локально» и нажмите «Скачать с входом Chrome». Загрузка сама не возобновится.','chrome-note');
  note.setAttribute('role','status');
  const open=el('button','Войти в Chrome');
  const retry=el('button','Скачать с входом Chrome','primary');
  const controls=el('div',undefined,'watch-actions');
  controls.append(open,retry);
  async function request(action){
    const start=action==='youtube-chrome-retry';
    if(start&&!confirm('Использовать вход из отдельного профиля Chrome для этого ролика?\n'+j.watchUrl+'\n\nЛокальный yt-dlp получит доступ к сеансу этого профиля на одну попытку. YouTube может ограничить аккаунт.'))return;
    open.disabled=retry.disabled=true;
    note.textContent=start?'Запускаю загрузку…':'Открываю Chrome…';
    try{
      await api('job',{id:j.id,action});
      note.textContent=start?'Загрузка запущена.':'Если в YouTube виден ваш профиль, закройте только открывшееся окно и нажмите «Скачать с входом Chrome».';
      await refresh();
    }catch(e){note.textContent=e.message;}
    finally{open.disabled=retry.disabled=false;}
  }
  open.onclick=()=>request('youtube-chrome-open');
  retry.onclick=()=>request('youtube-chrome-retry');
  section.append(controls,note);
  return section;
}
function jobError(j){
  const box=el('div',j.error,'error');
  if(j.code==='YT_SIGN_IN'){
    box.classList.add('youtube-check');
    const when=new Date(j.finished);
    const time=j.finished&&Number.isFinite(when.getTime())
      ?' · '+when.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})
      :'';
    const reason=j.error.startsWith('YouTube требует подтверждения входа.')
      ?'YouTube запросил подтверждение входа при скачивании этого видео.'
      :j.error;
    box.replaceChildren(el('strong','Последняя попытка'+time),el('div',reason));
    const actions=el('div',undefined,'watch-actions');
    const retry=el('button','Повторить с файлом входа');
    retry.onclick=()=>act(()=>retryWithFile(j));
    actions.append(watchAnchor(j.watchUrl),retry);
    box.append(chromeControls(j),actions);
  }
  return box;
}
async function api(route,body){const r=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Local-Token':state.token},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Object.assign(Error(d.error),{watchUrl:d.watchUrl});return d;}
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
const statuses={queued:'В очереди',running:'Скачивается',done:'Сохранено',error:'Ошибка',cancelled:'Отменено',interrupted:'Прервано — можно повторить'};
let renderedJobs,settingParallel=false;
async function refresh(){if(polling||stopped)return;polling=true;try{const r=await fetch('/api/state');if(!r.ok)throw Error('Сервис недоступен');state=await r.json();if(!folderEdited&&document.activeElement!==folderField)folderField.value=state.folder;$('pause').textContent=state.paused?'Продолжить очередь':'Приостановить очередь';$('pause-note').hidden=!state.paused;$('count').textContent=state.jobs.length;
 if(!settingParallel){
   $('parallel').disabled=!state.parallel;
   $('parallel').value=String(state.parallel||1);
 }
 $('running').textContent=state.jobs.filter(j=>j.status==='running').length;
 $('pending').textContent=state.jobs.filter(j=>j.status==='queued').length;
 $('completed').textContent=state.jobs.filter(j=>j.status==='done').length;$('failed').textContent=state.jobs.filter(j=>['error','interrupted'].includes(j.status)).length;
 for(const j of state.jobs){
   const first=originalVideo(j);
   if(first){j.title=first;j.url=first;j.legacy=true;}
 }
 const signature=JSON.stringify(state.jobs);
 if(signature===renderedJobs&&state.ready)return;
 const frag=document.createDocumentFragment();for(const j of [...state.jobs].reverse()){const card=el('article',undefined,'job');card.id='job-'+j.id;card.tabIndex=-1;card.append(el('div',j.quality==='mp3'?'♫':'▷','job-icon'));const content=el('div');content.append(el('h3',j.title),el('div',`${statuses[j.status]} · ${j.quality==='best'?'Лучшее':j.quality==='mp3'?'MP3':j.quality.startsWith('mp4-')?'MP4 · до '+j.quality.slice(4)+'p':j.quality+'p'}${j.status==='running'?` · ${Math.round(j.progress)}% · ${j.speed||''}`:''}`,'meta'));if(j.status==='running'){const p=el('progress');p.max=100;p.value=j.progress;content.append(p);}if(j.verifying)content.append(el('div','Проверяю файл…','meta'));
 if(j.recovery&&j.status!=='done')content.append(el('div',j.recovery+'. Сохраняем новую копию.','meta'));
 if(j.recovery&&j.previousFiles?.length)content.append(el('small','Предыдущий путь · '+j.previousFiles.join('\n')));
 if(j.error)content.append(jobError(j));if(j.status==='done')content.append(el('small',j.files?.join('\n')||j.folder));card.append(content);
 if(j.status==='done'&&j.files?.length){const play=el('button','Смотреть');play.onclick=()=>localPlayer.open(j.id,play);card.append(play);}
 if(j.status==='done'&&state.parallel){
   const verify=el('button','Проверить файл');
   verify.disabled=!!j.verifying;
   verify.onclick=()=>act(async()=>{
     verify.disabled=true;
     message('Проверяю файл…');
     try{
       const result=await api('job',{id:j.id,action:'verify'});
       if(result.ok)message(result.baseline?'Размер и SHA-256 совпадают.':'Файл читается. Сохранил размер и SHA-256 для будущих проверок.');
       else message(result.reason+'. Добавьте ссылку ещё раз для загрузки новой копии.',true);
     }finally{verify.disabled=false;}
   });
   card.append(verify);
 }
 if(['queued','running','error','cancelled','interrupted'].includes(j.status)){const cancel=['queued','running'].includes(j.status);const b=el('button',cancel?'Отменить':j.code==='YT_SIGN_IN'?'Без входа':'Повторить');b.onclick=()=>act(()=>api('job',{id:j.id,action:cancel?'cancel':'retry'}));card.append(b);}frag.append(card);}if(!state.jobs.length)frag.append(el('div','Здесь появятся ваши загрузки. Начните со ссылки выше.','empty'));$('jobs').replaceChildren(frag);renderedJobs=signature;if(!state.ready)message('Компоненты не установлены. Запустите Update.cmd.',true);
 }catch(e){message('Нет связи с сервисом. Запустите Start.cmd и обновите страницу.',true);}finally{polling=false;}}
async function act(fn){try{await fn();await refresh();}catch(e){message(e.message,true);}}
function urls(){
  const list=splitLinks($('links').value);
  if(!list.length)throw Error('Вставьте хотя бы одну ссылку');
  if(list.length>100)throw Error('Не более 100 ссылок');
  if(list.length>1)$('links').value=list.join('\n');
  return list;
}
let revision=0;
function timeLabel(seconds){
  if(!Number.isFinite(seconds)||seconds<=0)return '';
  const minutes=Math.floor(seconds/60);
  const pad=n=>String(n).padStart(2,'0');
  const clock=minutes>=60?Math.floor(minutes/60)+':'+pad(minutes%60):minutes;
  return clock+':'+pad(Math.floor(seconds%60));
}
function formatLabel(v){
  const size=v.bytes>=1073741824?[1073741824,'ГБ']:v.bytes>=1048576?[1048576,'МБ']:[1024,'КБ'];
  return ['MP4',v.width?v.width+' × '+v.height:v.height+'p',
    v.fps?Math.round(v.fps)+' кадр/с':'',
    v.bytes?'≈ '+(v.bytes/size[0]).toLocaleString('ru',{maximumFractionDigits:1})+' '+size[1]:''
  ].filter(Boolean).join(' · ');
}
function selectionChanged(){
  const count=document.querySelectorAll('#items input:checked').length;
  $('all').checked=count===items.length;
  $('all').indeterminate=count>0&&count<items.length;
  $('add').disabled=count===0;
  $('direct').disabled=items.length>0&&count===0;
  $('direct').textContent=items.length?'Скачать выбранные':'Скачать ссылки';
}
function resultRow(item,index){
  const row=el('div',undefined,'result');
  const label=el('label'),check=el('input');
  check.type='checkbox';check.checked=true;check.value=index;check.onchange=selectionChanged;
  const description=el('span',item.title||item.url);
  const site=siteVideo(item.url)?.site||(watchLink(item.url)?'YouTube':'');
  const caption=[site,item.author,timeLabel(item.duration)].filter(Boolean).join(' · ');
  if(caption)description.append(el('small',caption));
  label.append(check,description);
  row.append(label);
  if(item.variants?.length){
    const pick=el('select');
    pick.setAttribute('aria-label','Предел качества для '+item.title);
    pick.add(new Option('Как выбрано выше',''));
    for(const v of item.variants)pick.add(new Option(formatLabel(v),'mp4-'+v.height));
    pick.onchange=()=>{item.quality=pick.value||undefined;};
    row.append(pick);
  }
  return row;
}
$('analyze').onclick=async()=>{
  const button=$('analyze'),version=revision;
  button.disabled=true;
  try{
    const list=urls(),failures=[];
    items=[];
    $('direct').disabled=true;
    $('results').hidden=true;
    for(const [i,url] of list.entries()){
      message('Проверяю ссылку '+(i+1)+' из '+list.length+'…');
      try{
        const data=await api('analyze',{url});
        if(version!==revision)return;
        if(!data.items.length)throw Error('Нет доступных записей.');
        items.push(...data.items);
        if(list.length===1&&data.items.length===1&&!$('preview').hidden){
          const item=data.items[0];
          $('video-title').textContent=item.title;
          $('video-author').textContent=[item.author,timeLabel(item.duration)].filter(Boolean).join(' · ');
        }
      }catch(e){
        if(version!==revision)return;
        if(list.length===1)throw e;
        failures.push('Ссылка '+(i+1)+' — '+e.message);
      }
    }
    $('items').replaceChildren(...items.map(resultRow));
    $('results').hidden=!items.length;
    selectionChanged();
    message('Найдено записей — '+items.length+'.',!!failures.length);
    for(const reason of failures)$('message').append(el('div',reason));
  }catch(e){showFailure(e);}
  finally{button.disabled=false;if($('results').hidden)$('direct').disabled=false;}
};
$('all').onchange=()=>{
  for(const c of document.querySelectorAll('#items input'))c.checked=$('all').checked;
  selectionChanged();
};
async function add(selected){
  const preset=$('quality').value;
  const body=selected.map(({url,title,quality,playlistIndex})=>({url,title,quality,playlistIndex}))
    .filter(x=>!state.jobs.some(j=>j.legacy&&j.url===x.url&&j.quality===(x.quality??preset)&&
      ['queued','running','done'].includes(j.status)));
  if(body.length)message('Проверяю очередь и сохранённые файлы…');
  const result=body.length?await api('add',{items:body,quality:preset}):{added:0};
  const feedback=['Добавлено в очередь — '+result.added+'.'];
  if(result.verified)feedback.push('Файлы проверены и уже сохранены — '+result.verified+'.');
  if(result.recovering)feedback.push('Из них на восстановление — '+result.recovering+'.');
  const skipped=selected.length-result.added-(result.verified||0);
  if(skipped>0)feedback.push('Пропущено повторов — '+skipped+'.');
  message(feedback.join(' '));
  await refresh();
}
function addSelected(){
  const selected=[...document.querySelectorAll('#items input:checked')].map(c=>items[Number(c.value)]);
  return add(selected);
}
$('add').onclick=()=>act(addSelected);
let preview,previewTimer;
const previewCache=new Map();
function renderPreview(info){
  $('video-title').textContent=info.title||'Видео на YouTube';
  $('video-author').textContent=info.author||'Описание недоступно. Проверьте доступ на YouTube.';
}
function updatePreview(){
  revision++;
  $('direct').textContent='Скачать ссылки';
  $('direct').disabled=false;
  const list=splitLinks($('links').value);
  const raw=list.length===1?list[0]:'';
  const url=watchLink(raw), entry=siteVideo(raw);
  $('link-count').textContent=list.length>1?'Ссылок в списке — '+list.length:'';
  clearTimeout(previewTimer);
  preview=null;
  $('preview').hidden=!url&&!entry;
  $('results').hidden=true;
  $('cover').hidden=true;
  $('cover').removeAttribute('src');
  if(!url&&!entry)return;
  $('site-name').textContent=entry?.site||'YouTube';
  $('poster-site').textContent=entry?.site||'YouTube';
  if(entry){
    $('source').href=entry.url;
    $('video-title').textContent=new URL(entry.url).pathname.slice(1).replace(/\/$/,'');
    $('video-author').textContent='Нажмите «Проверить ссылки», чтобы узнать название и доступные форматы.';
    return;
  }
  const id=new URL(url).searchParams.get('v');
  const current={url,id,title:''};
  preview=current;
  $('source').href=url;
  $('video-title').textContent='Загружаю обложку и название…';
  $('video-author').textContent='';
  previewTimer=setTimeout(async()=>{
    const cover=$('cover');
    cover.onload=()=>{if(preview===current)cover.hidden=false;};
    cover.onerror=()=>{cover.hidden=true;};
    cover.src='https://i.ytimg.com/vi/'+id+'/mqdefault.jpg';
    try{
      const info=previewCache.get(id)||await api('preview',{url});
      if(preview!==current||info.id!==id)return;
      if(info.title)previewCache.set(id,info);
      current.title=info.title;
      renderPreview(info);
    }catch{if(preview===current)renderPreview({});}
  },350);
}
$('links').addEventListener('input',()=>{message('');updatePreview();});
$('paste').onclick=async()=>{
  try{
    const text=(await navigator.clipboard.readText()).trim();
    const list=splitLinks(text);
    if(list.length>100){message('Не более 100 ссылок',true);return;}
    if(!list.length||list.some(x=>{
      try{const u=new URL(x);return !['http:','https:'].includes(u.protocol)||u.username||u.password;}
      catch{return true;}
    })){message('В буфере нет подходящих ссылок. Скопируйте адрес видео.',true);return;}
    $('links').value=list.join('\n');message('');updatePreview();
  }catch{message('Вставьте ссылку сочетанием Ctrl + V в поле выше.',true);$('links').focus();}
};
function importVideo(){
  const ref=fromHelper(location.hash);
  if(!ref)return;
  $('links').value=ref.url;
  $('quality').value=ref.quality;
  updatePreview();
  history.replaceState(null,'',location.pathname+location.search);
  message('Ссылка готова. Выберите качество и нажмите «Скачать ссылки».');
}
async function downloadLinks(){
  if(!$('results').hidden)return addSelected();
  const list=urls(),single=list.length===1?watchLink(list[0]):null;
  if(single){
    const job=state.jobs.find(j=>j.quality===$('quality').value&&watchLink(j.url)===single&&
      (['running','queued'].includes(j.status)||j.code==='YT_SIGN_IN'));
    if(job){
      const blocked=job.code==='YT_SIGN_IN';
      message(blocked?'YouTube запросил вход. Выберите способ в очереди.':'Этот ролик с таким качеством уже есть в очереди.',blocked);
      const card=document.getElementById('job-'+job.id);
      if(card){card.focus({preventScroll:true});card.scrollIntoView({block:'center'});}
      return;
    }
  }
  await add(list.map(url=>({url,title:single&&preview?.url===single&&preview.title||url})));
}
$('direct').onclick=()=>act(downloadLinks);

$('parallel').onchange=async()=>{
  const select=$('parallel');
  settingParallel=true;
  select.disabled=true;
  try{
    const result=await api('settings',{parallel:Number(select.value)});
    select.value=String(result.parallel);
    message('Лимит одновременных загрузок — '+result.parallel+'. Текущие загрузки продолжатся.');
  }catch(e){select.value=String(state.parallel);message(e.message,true);}
  finally{settingParallel=false;select.disabled=false;await refresh();}
};
$('pause').onclick=()=>act(()=>api('settings',{paused:!state.paused}));
const folderField=$('folder'), folderStatus=$('folder-status');
let folderEdited=false;
function folderMessage(text,bad=false){
  folderStatus.textContent=text;
  folderStatus.classList.toggle('bad',bad);
}
folderField.oninput=()=>{
  folderEdited=folderField.value!==state?.folder;
  folderMessage('');
};
async function folderAction(save){
  if(!save && folderEdited){
    folderMessage('Чтобы открыть новую папку, сначала нажмите «Сохранить».',true);
    return;
  }
  $('save-folder').disabled=$('open-folder').disabled=folderField.disabled=true;
  folderMessage(save?'Сохраняем путь…':'Открываем папку…');
  try{
    if(save){
      const result=await api('settings',{folder:folderField.value});
      folderEdited=false;
      folderField.value=result.folder;
      folderMessage('Папка сохранена для новых загрузок.');
    }else{
      const result=await api('folder',{});
      folderMessage('Проводник открыл папку «'+result.folder+'».');
    }
  }catch(e){
    folderMessage(e.message,true);
  }finally{
    $('save-folder').disabled=$('open-folder').disabled=folderField.disabled=false;
  }
}
$('save-folder').onclick=()=>folderAction(true);
$('open-folder').onclick=()=>folderAction(false);

$('stop').onclick=()=>act(async()=>{if(!confirm('Остановить сервис и все текущие загрузки? Прерванные задания можно повторить после запуска.'))return;await api('stop',{});stopped=true;message('Сервис остановлен. Можно закрыть вкладку.');});
await refresh();
if(state?.addonFolder)$('addon-folder').textContent=state.addonFolder;
window.addEventListener('hashchange',importVideo);
importVideo();setInterval(refresh,1500);

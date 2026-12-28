import http from 'node:http';
import {openDownloadFolder} from './open-folder.mjs';
import {previewInfo,youtubeCheck,jobView,authenticatedArgs,chooseLocalFile,desktopChrome,authFailure} from './youtube-check.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {validURL,options,mediaVariants} from './download-options.mjs';
import {splitLinks,originalVideo,watchLink} from './public/youtube.js';
import {inspectFiles} from './media-files.mjs';
import {createPlaybackLibrary} from './playback.mjs';
export {validURL,options} from './download-options.mjs';
export const ROOT=path.dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.PORT||8765), token=randomBytes(24).toString('hex');
const data=process.env.MEDIA_DATA||path.join(ROOT,'data');fs.mkdirSync(data,{recursive:true});
const stateFile=path.join(data,'state.json');
let state={folder:path.join(ROOT,'downloads'),paused:false,jobs:[]};
try{state=JSON.parse(fs.readFileSync(stateFile,'utf8'));}catch{}
const playback=createPlaybackLibrary(id=>state.jobs.find(job=>job.id===id));
const validParallel=n=>Number.isInteger(n)&&n>=1&&n<=4;
if(!validParallel(state.parallel))state.parallel=2;
for(const j of state.jobs){
  if(['running','queued'].includes(j.status))j.status='interrupted';
  const first=originalVideo(j);
  if(first)j.title=j.url=first;
}
let analyzing=0, closing=false, choosing=false;
const children=new Set(),active=new Map(),checks=new Map();
function jobKey(j){
  const video=watchLink(j.url);
  // A direct request for a page of embeds takes the first item. A watch
  // link with a list parameter can instead identify a specific video.
  return JSON.stringify([j.playlistIndex?j.url:(video||j.url),j.quality,j.playlistIndex??(video?null:1)]);
}
const sameVideo=(a,b)=>jobKey(a)===jobKey(b);
const pending=j=>['queued','running'].includes(j.status)||active.has(j.id);
function verifySaved(j){
  if(!checks.has(j.id)){
    const check=inspectFiles(j).finally(()=>checks.delete(j.id));
    checks.set(j.id,check);
  }
  return checks.get(j.id);
}
function requeue(j,reason){
  if(reason){
    j.previousFiles=j.files;
    j.recovery=reason;
    // A unique output name keeps the previous file intact even if it reappears.
    j.suffix=' [copy-'+randomUUID().slice(0,8)+']';
    j.files=[];
    delete j.checksums;
  }
  j.status='queued';
  j.progress=0;
  j.error='';
  delete j.speed;
  delete j.eta;
  delete j.finished;
}
function save(){fs.writeFileSync(stateFile+'.tmp',JSON.stringify(state,null,2));fs.renameSync(stateFile+'.tmp',stateFile);}
save();
function common(){return ['--ignore-config','--no-plugin-dirs','--no-colors','--encoding','utf-8','--socket-timeout','20','--retries','3','--fragment-retries','3','--ffmpeg-location',path.join(ROOT,'bin'),'--js-runtimes',`node:${process.execPath}`];}
function tool(args){const c=spawn(path.join(ROOT,'bin','yt-dlp.exe'),[...common(),...args],{cwd:ROOT,windowsHide:true,stdio:['ignore','pipe','pipe']});c.stdout.setEncoding('utf8');c.stderr.setEncoding('utf8');children.add(c);c.once('close',()=>children.delete(c));c.once('error',()=>children.delete(c));return c;}
function kill(child){if(!child?.pid)return; if(process.platform==='win32'){const p=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true});p.on('error',()=>child.kill());}else child.kill('SIGTERM');}
function run(args,timeout=90000){return new Promise((resolve,reject)=>{const c=tool(args);let out='',err='';const timer=setTimeout(()=>{kill(c);reject(Error('Сайт не ответил вовремя. Попробуйте ещё раз.'));},timeout);c.stdout.on('data',b=>{out+=b;if(out.length>12000000){kill(c);reject(Error('Ответ слишком большой'));}});c.stderr.on('data',b=>err=(err+b).slice(-8000));c.on('error',e=>{clearTimeout(timer);reject(e);});c.on('close',code=>{clearTimeout(timer);code===0?resolve(out):reject(Error(err||`Загрузчик завершился: ${code}`));});});}
function pump(){
 if(state.paused||closing||choosing||[...active.values()].some(a=>a.exclusive))return;
 for(const j of state.jobs){
   if(active.size>=state.parallel)break;
   if(j.status!=='queued'||[...active.values()].some(a=>sameVideo(j,a.j)))continue;
   startJob(j);
 }
}
function startJob(j,auth=[]){
 const target=auth.length?jobView(j).watchUrl:j.url;
 if(!target)throw Error('Ссылка на видео недоступна.');
 try{
   fs.mkdirSync(j.folder,{recursive:true});
   fs.accessSync(j.folder,fs.constants.W_OK);
 }catch{
   j.status='error';
   j.folderError=true;
   j.error='Папка загрузки недоступна. Выберите доступную папку в настройках и нажмите «Повторить».';
   save();
   return;
 }
 delete j.folderError;
 j.status='running';j.progress=0;j.error='';j.files=[];save();
 const selection=j.playlistIndex?['--playlist-items',String(j.playlistIndex)]:['--no-playlist','--playlist-items','1'];
 const args=[...auth,...options(j.quality),'--newline','--progress','--progress-template','download:PROGRESS:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s','--print','after_move:FILE:%(filepath)s','--no-simulate','--windows-filenames','--no-overwrites','--continue',...selection,'-P',j.folder,'-o','%(title).160B [%(id)s] ['+j.quality+']'+(j.suffix||'')+'.%(ext)s','--',target];
 const c=tool(args),slot={c,j,exclusive:auth.length>0,controller:new AbortController()};
 active.set(j.id,slot);
 let buffer='',errors='';
 const line=s=>{if(s.startsWith('FILE:'))j.files.push(s.slice(5).trim());if(s.startsWith('PROGRESS:')){const [pc,speed,eta]=s.slice(9).split('|');j.progress=Math.min(100,parseFloat(pc)||0);j.speed=speed?.trim();j.eta=eta?.trim();}};
 c.stdout.on('data',b=>{buffer+=b;const lines=buffer.split(/\r?\n/);buffer=lines.pop();lines.forEach(line);});c.stderr.on('data',b=>errors=(errors+b).slice(-6000));
 let finished=false;
 async function finish(code,err){
   if(finished)return;
   finished=true;
   if(buffer)line(buffer);
   try {
     if(j.status!=='running'||closing)return;
     if(code!==0){
       const reason=err||errors||'Не удалось скачать';
       j.status='error';
       j.error=auth.length?authFailure(reason,auth[0]==='--cookies-from-browser'?'chrome':'file'):reason;
       return;
     }
     slot.verifying=true;
     const result=await inspectFiles(j,slot.controller.signal);
     if(j.status!=='running'||closing)return;
     if(result.reason)throw Error(result.reason+'. Нажмите «Повторить» для загрузки новой копии.');
     j.checksums=result.checksums;
     j.status='done';
     j.progress=100;
     j.error='';
   }catch(e){
     if(j.status==='running'&&!closing){j.status='error';j.error=e.message;}
   }finally{
     j.finished=new Date().toISOString();
     active.delete(j.id);
     save();
     pump();
   }
 }
 c.on('error',e=>finish(1,e.message));c.on('close',code=>finish(code));
}
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));}
async function body(req){let b='';for await(const c of req){b+=c;if(b.length>1000000)throw Error('Слишком большой запрос');}return JSON.parse(b||'{}');}
const server=http.createServer(async(req,res)=>{try{
 if(req.headers.host!==`127.0.0.1:${port}`&&req.headers.host!==`localhost:${port}`)return json(res,403,{error:'Недопустимый адрес'});
 if(req.headers.origin&&!['http://127.0.0.1:'+port,'http://localhost:'+port].includes(req.headers.origin))return json(res,403,{error:'Посторонний источник запроса'});
 const u=new URL(req.url,'http://127.0.0.1');
 if(['GET','HEAD'].includes(req.method)&&u.pathname.startsWith('/local-media/'))return await playback.serve(req,res,u);
 if(req.method==='GET'&&u.pathname==='/api/state')return json(res,200,{...state,jobs:state.jobs.map(j=>({...jobView(j),verifying:checks.has(j.id)||!!active.get(j.id)?.verifying})),token,addonFolder:path.join(ROOT,'chrome-extension'),ready:['yt-dlp','ffmpeg','ffprobe'].every(name=>fs.existsSync(path.join(ROOT,'bin',name+'.exe')))});
 if(req.method==='POST'&&u.pathname.startsWith('/api/')){
 if(req.headers['x-local-token']!==token)return json(res,403,{error:'Обновите страницу'});const b=await body(req);
 if(u.pathname==='/api/playback')return json(res,200,await playback.describe(b.id));
 if(u.pathname==='/api/preview')return json(res,200,await previewInfo(b.url));
  if(u.pathname==='/api/analyze'){
   if(analyzing>=2)return json(res,429,{error:'Дождитесь завершения проверки'});
   analyzing++;
   try{
    if(splitLinks(b.url).length!==1)throw Error('Проверяйте по одной ссылке за запрос');
    const url=validURL(b.url);
    let raw;
    try{raw=await run(['--dump-single-json','--skip-download','--flat-playlist','--playlist-end','100','--',url]);}
    catch(e){const info=youtubeCheck(e.message,url);if(info)return json(res,400,info);throw e;}
    const info=JSON.parse(raw);
    const list=info.entries||[info];
    const items=list.map((x,i)=>{
      if(!x)return null;
      const variants=mediaVariants(x.formats);
      // An HTML page may embed multiple videos sharing one webpage_url.
      // Keep their original positions, without persisting temporary stream URLs.
      let link=url,playlistIndex;
      if(info.entries){
        const page=x.webpage_url||(/^https?:\/\//i.test(x.url||'')?x.url:null);
        if(x.ie_key==='Youtube'&&/^[\w-]{11}$/.test(x.id))link='https://www.youtube.com/watch?v='+x.id;
        else if(page&&page!==url&&page!==info.webpage_url)link=page;
        else playlistIndex=i+1;
      }
      return {title:x.title||x.id||link,url:link,playlistIndex,duration:x.duration,
        author:x.channel||x.uploader,variants,heights:variants.map(v=>v.height)};
    }).filter(Boolean);
    return json(res,200,{title:info.title,playlist:!!info.entries,items});
   }finally{analyzing--;}
  }
  if(u.pathname==='/api/add'){
   if(!Array.isArray(b.items)||!b.items.length||b.items.length>100)throw Error('Выберите от 1 до 100 записей');
   options(b.quality);
   const items=[];
   for(const x of b.items){
    const quality=x.quality??b.quality;
    options(quality);
    const links=splitLinks(x.url);
    const {playlistIndex}=x;
    if(playlistIndex!==undefined&&(!Number.isInteger(playlistIndex)||playlistIndex<1||playlistIndex>100||links.length!==1))
      throw Error('Выберите номер ролика от 1 до 100 для одной ссылки.');
    if(!links.length)throw Error('Нужна ссылка HTTP или HTTPS без пароля');
    if(items.length+links.length>100)throw Error('Выберите от 1 до 100 записей');
    for(const url of links){
      const title=links.length===1&&x.title?String(x.title):url;
      items.push({url:validURL(url),title:title.slice(0,250),quality,playlistIndex});
    }
   }
   let added=0,verified=0,recovering=0;
   const seen=new Set();
   for(const x of items){
    const key=jobKey(x);
    if(seen.has(key))continue;
    seen.add(key);
    if(state.jobs.some(j=>pending(j)&&sameVideo(j,x)))continue;
    const saved=state.jobs.findLast(j=>j.status==='done'&&sameVideo(j,x));
    if(saved){
      const result=await verifySaved(saved);
      if(closing)throw Error('Сервис завершает работу');
      if(saved.status!=='done')continue;
      if(result.checksums){
        saved.checksums=result.checksums;
        verified++;
        continue;
      }
      requeue(saved,result.reason);
      saved.folder=state.folder;
      recovering++;
    }else{
      // Generic extractors may use the same basename as both title and ID.
      // Keep existing paths (including .part files) and stable YouTube IDs.
      const suffix=!x.playlistIndex&&watchLink(x.url)?'':' ['+createHash('sha256').update(x.playlistIndex?key:x.url).digest('hex').slice(0,12)+']';
      state.jobs.push({...x,suffix,id:randomUUID(),folder:state.folder,status:'queued',created:new Date().toISOString(),progress:0,files:[]});
    }
    added++;
    save();pump();
   }
   save();pump();return json(res,200,{added,verified,recovering});
  }
 if(u.pathname==='/api/settings'){
   if(b.parallel!==undefined&&!validParallel(b.parallel))throw Error('Выберите от 1 до 4 одновременных загрузок');
   if(b.folder!==undefined){if(typeof b.folder!=='string'||!path.isAbsolute(b.folder)||b.folder.startsWith('\\\\'))throw Error('Укажите абсолютный путь к локальной папке');fs.mkdirSync(b.folder,{recursive:true});fs.accessSync(b.folder,fs.constants.W_OK);state.folder=path.resolve(b.folder);}
   if(typeof b.paused==='boolean')state.paused=b.paused;
   if(b.parallel!==undefined)state.parallel=b.parallel;
   save();pump();return json(res,200,{ok:true,folder:state.folder,parallel:state.parallel});
 }
 if(u.pathname==='/api/job'){const j=state.jobs.find(x=>x.id===b.id);if(!j)throw Error('Задание не найдено');
 if(b.action==='verify'&&j.status==='done'){
   const baseline=!!j.checksums?.length;
   const result=await verifySaved(j);
   if(closing||j.status!=='done')throw Error('Очередь изменилась');
   if(result.checksums){j.checksums=result.checksums;save();}
   return json(res,200,{ok:!!result.checksums,baseline,reason:result.reason});
 }
 if(b.action==='youtube-chrome-open'||b.action==='youtube-chrome-retry'){
   if(Object.keys(b).some(key=>!['id','action'].includes(key)))throw Error('Допустим только идентификатор задания.');
   if(jobView(j).code!=='YT_SIGN_IN')throw Error('Выберите ролик с требованием входа YouTube.');
   const browser=desktopChrome();
   if(b.action==='youtube-chrome-open'){
     await browser.open(j);
     return json(res,200,{ok:true});
   }
   if(active.size||state.paused||closing||choosing)throw Error('Дождитесь свободной очереди и снимите паузу.');
   startJob(j,browser.download(j));
   return json(res,200,{ok:true});
 }
 if(b.action==='youtube-retry'){
   if(jobView(j).code!=='YT_SIGN_IN')throw Error('Повтор с входом доступен только после запроса YouTube.');
   if(choosing||active.size||state.paused||closing)throw Error('Для повтора дождитесь свободной очереди и снимите паузу.');
   choosing=true;
   try {
     const file=await chooseLocalFile();
     if(!file)return json(res,200,{cancelled:true});
     if(active.size||state.paused||closing||jobView(j).code!=='YT_SIGN_IN')throw Error('Состояние очереди изменилось. Повторите выбор.');
     startJob(j,authenticatedArgs(j,file));
     return json(res,200,{ok:true});
   } finally {choosing=false;pump();}
 }
 if(b.action==='cancel'&&['running','queued'].includes(j.status)){
   j.status='cancelled';
   const slot=active.get(j.id);
   if(slot){
     slot.controller.abort();
     if(children.has(slot.c))kill(slot.c);
   }
 }else if(b.action==='retry'&&['error','cancelled','interrupted'].includes(j.status)){
   if(active.has(j.id))throw Error('Дождитесь остановки задания');
   if(state.jobs.some(other=>other!==j&&pending(other)&&sameVideo(j,other)))throw Error('Видео уже в очереди');
   if(j.folderError)j.folder=state.folder;
   if(j.files?.length){
     const result=await verifySaved(j);
     if(closing||pending(j))throw Error('Очередь изменилась');
     if(result.checksums){
       Object.assign(j,{status:'done',checksums:result.checksums,progress:100,error:''});
       save();return json(res,200,{ok:true,verified:1});
     }
     requeue(j,result.reason);
   }else requeue(j);
 }else throw Error('Действие сейчас недоступно');
 save();pump();return json(res,200,{ok:true});}
 if(u.pathname==='/api/folder'){
   const folder=state.folder;
   await openDownloadFolder(folder);
   return json(res,200,{ok:true,folder});
  }
 if(u.pathname==='/api/stop'){json(res,200,{ok:true});setTimeout(shutdown,200);return;}
 return json(res,404,{error:'Не найдено'});
 }
 if(req.method==='GET'&&['/','/app.js','/youtube.js','/playback.js','/playback-state.js','/style.css','/chrome-extension/platforms.js'].includes(u.pathname)){const name=u.pathname==='/'?'index.html':u.pathname.slice(1);res.writeHead(200,{'Content-Type':name.endsWith('html')?'text/html; charset=utf-8':name.endsWith('css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data: https://i.ytimg.com; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});fs.createReadStream(name==='chrome-extension/platforms.js'?path.join(ROOT,name):path.join(ROOT,'public',name)).pipe(res);return;}
 json(res,404,{error:'Не найдено'});
 }catch(e){json(res,400,{error:e.message});}});
function shutdown(){
 closing=true;
 for(const {j,controller} of active.values()){
   if(j.status==='running')j.status='interrupted';
   controller.abort();
 }
 for(const c of children)kill(c);
 save();server.close();setTimeout(()=>process.exit(0),1000).unref();
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){server.listen(port,'127.0.0.1',()=>console.log(`Медиа Локально: http://127.0.0.1:${port}`));server.on('error',e=>{console.error(e.message);process.exitCode=1;});process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);}

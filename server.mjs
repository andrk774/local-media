import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID,randomBytes} from 'node:crypto';
export const ROOT=path.dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.PORT||8765), token=randomBytes(24).toString('hex');
const data=process.env.MEDIA_DATA||path.join(ROOT,'data');fs.mkdirSync(data,{recursive:true});
const stateFile=path.join(data,'state.json');
let state={folder:path.join(ROOT,'downloads'),paused:false,jobs:[]};
try{state=JSON.parse(fs.readFileSync(stateFile,'utf8'));}catch{}
for(const j of state.jobs)if(['running','queued'].includes(j.status))j.status='interrupted';
let active=null, analyzing=0, closing=false;const children=new Set();
function save(){fs.writeFileSync(stateFile+'.tmp',JSON.stringify(state,null,2));fs.renameSync(stateFile+'.tmp',stateFile);}
save();
export function validURL(raw){const u=new URL(raw);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw Error('Нужна ссылка HTTP или HTTPS без пароля');return u.href;}
export function options(quality){if(!['best','1080','720','480','mp3'].includes(quality))throw Error('Неизвестное качество');return quality==='mp3'?['-f','bestaudio/best','-x','--audio-format','mp3','--audio-quality','0']:['-f',quality==='best'?'bv*+ba/b':`bv*[height<=${quality}]+ba/b[height<=${quality}]`,'--merge-output-format','mkv'];}
function common(){return ['--ignore-config','--no-plugin-dirs','--no-colors','--socket-timeout','20','--retries','3','--fragment-retries','3','--ffmpeg-location',path.join(ROOT,'bin'),'--js-runtimes',`node:${process.execPath}`];}
function tool(args){const c=spawn(path.join(ROOT,'bin','yt-dlp.exe'),[...common(),...args],{cwd:ROOT,windowsHide:true,stdio:['ignore','pipe','pipe']});children.add(c);c.once('close',()=>children.delete(c));c.once('error',()=>children.delete(c));return c;}
function kill(child){if(!child?.pid)return; if(process.platform==='win32'){const p=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true});p.on('error',()=>child.kill());}else child.kill('SIGTERM');}
function run(args,timeout=90000){return new Promise((resolve,reject)=>{const c=tool(args);let out='',err='';const timer=setTimeout(()=>{kill(c);reject(Error('Сайт не ответил вовремя. Попробуйте ещё раз.'));},timeout);c.stdout.on('data',b=>{out+=b;if(out.length>12000000){kill(c);reject(Error('Ответ слишком большой'));}});c.stderr.on('data',b=>err=(err+b).slice(-8000));c.on('error',e=>{clearTimeout(timer);reject(e);});c.on('close',code=>{clearTimeout(timer);code===0?resolve(out):reject(Error(err||`Загрузчик завершился: ${code}`));});});}
function pump(){if(active||state.paused||closing)return;const j=state.jobs.find(x=>x.status==='queued');if(!j)return;try{fs.mkdirSync(j.folder,{recursive:true});}catch(e){j.status='error';j.error=e.message;save();setImmediate(pump);return;}j.status='running';j.progress=0;j.error='';j.files=[];save();
 const args=[...options(j.quality),'--newline','--progress','--progress-template','download:PROGRESS:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s','--print','after_move:FILE:%(filepath)s','--no-simulate','--windows-filenames','--no-overwrites','--no-playlist','-P',j.folder,'-o','%(title).160B [%(id)s] ['+j.quality+'].%(ext)s','--',j.url];
 const c=tool(args);active={c,j};let buffer='',errors='';
 const line=s=>{if(s.startsWith('FILE:'))j.files.push(s.slice(5).trim());if(s.startsWith('PROGRESS:')){const [pc,speed,eta]=s.slice(9).split('|');j.progress=Math.min(100,parseFloat(pc)||0);j.speed=speed?.trim();j.eta=eta?.trim();}};
 c.stdout.on('data',b=>{buffer+=b;const lines=buffer.split(/\r?\n/);buffer=lines.pop();lines.forEach(line);});c.stderr.on('data',b=>errors=(errors+b).slice(-6000));
 let finished=false;function finish(code,err){if(finished)return;finished=true;if(buffer)line(buffer);if(j.status!=='cancelled'&&!closing){j.status=code===0?'done':'error';j.error=code===0?'':err||errors||'Не удалось скачать';if(code===0)j.progress=100;}j.finished=new Date().toISOString();active=null;save();pump();}
 c.on('error',e=>finish(1,e.message));c.on('close',code=>finish(code));
}
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));}
async function body(req){let b='';for await(const c of req){b+=c;if(b.length>1000000)throw Error('Слишком большой запрос');}return JSON.parse(b||'{}');}
const server=http.createServer(async(req,res)=>{try{
 if(req.headers.host!==`127.0.0.1:${port}`&&req.headers.host!==`localhost:${port}`)return json(res,403,{error:'Недопустимый адрес'});
 if(req.headers.origin&&!['http://127.0.0.1:'+port,'http://localhost:'+port].includes(req.headers.origin))return json(res,403,{error:'Посторонний источник запроса'});
 const u=new URL(req.url,'http://127.0.0.1');
 if(req.method==='GET'&&u.pathname==='/api/state')return json(res,200,{...state,token,ready:fs.existsSync(path.join(ROOT,'bin','yt-dlp.exe'))&&fs.existsSync(path.join(ROOT,'bin','ffmpeg.exe'))});
 if(req.method==='POST'&&u.pathname.startsWith('/api/')){
 if(req.headers['x-local-token']!==token)return json(res,403,{error:'Обновите страницу'});const b=await body(req);
 if(u.pathname==='/api/analyze'){if(analyzing>=2)return json(res,429,{error:'Дождитесь завершения проверки'});analyzing++;try{const url=validURL(b.url);const raw=await run(['--dump-single-json','--skip-download','--flat-playlist','--playlist-end','100','--',url]);const info=JSON.parse(raw);const list=info.entries||[info];return json(res,200,{title:info.title,playlist:!!info.entries,items:list.filter(Boolean).map(x=>({title:x.title||x.id,url:x.webpage_url||(/^https?:/.test(x.url||'')?x.url:(x.ie_key==='Youtube'?'https://www.youtube.com/watch?v='+x.id:url)),duration:x.duration,heights:[...new Set((x.formats||[]).map(f=>f.height).filter(Boolean))].sort((a,b)=>b-a)}))});}finally{analyzing--;}}
 if(u.pathname==='/api/add'){if(!Array.isArray(b.items)||!b.items.length||b.items.length>100)throw Error('Выберите от 1 до 100 записей');options(b.quality);const items=b.items.map(x=>({url:validURL(x.url),title:String(x.title||x.url).slice(0,250)}));let added=0;for(const x of items){if(state.jobs.some(j=>j.url===x.url&&j.quality===b.quality&&['queued','running','done'].includes(j.status)))continue;state.jobs.push({...x,id:randomUUID(),quality:b.quality,folder:state.folder,status:'queued',created:new Date().toISOString(),progress:0,files:[]});added++;}save();pump();return json(res,200,{added});}
 if(u.pathname==='/api/settings'){if(b.folder!==undefined){if(typeof b.folder!=='string'||!path.isAbsolute(b.folder)||b.folder.startsWith('\\\\'))throw Error('Укажите абсолютный путь к локальной папке');fs.mkdirSync(b.folder,{recursive:true});fs.accessSync(b.folder,fs.constants.W_OK);state.folder=path.resolve(b.folder);}if(typeof b.paused==='boolean')state.paused=b.paused;save();pump();return json(res,200,{ok:true});}
 if(u.pathname==='/api/job'){const j=state.jobs.find(x=>x.id===b.id);if(!j)throw Error('Задание не найдено');if(b.action==='cancel'&&['running','queued'].includes(j.status)){j.status='cancelled';if(active?.j===j)kill(active.c);}else if(b.action==='retry'&&['error','cancelled','interrupted'].includes(j.status)){if(active?.j===j)throw Error('Дождитесь остановки задания');j.status='queued';j.progress=0;j.error='';}else throw Error('Действие сейчас недоступно');save();pump();return json(res,200,{ok:true});}
 if(u.pathname==='/api/folder'){spawn('explorer.exe',[state.folder],{windowsHide:true}).on('error',()=>{});return json(res,200,{ok:true});}
 if(u.pathname==='/api/stop'){json(res,200,{ok:true});setTimeout(shutdown,200);return;}
 return json(res,404,{error:'Не найдено'});
 }
 if(req.method==='GET'&&['/','/app.js','/style.css'].includes(u.pathname)){const name=u.pathname==='/'?'index.html':u.pathname.slice(1);res.writeHead(200,{'Content-Type':name.endsWith('html')?'text/html; charset=utf-8':name.endsWith('css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});fs.createReadStream(path.join(ROOT,'public',name)).pipe(res);return;}
 json(res,404,{error:'Не найдено'});
 }catch(e){json(res,400,{error:e.message});}});
function shutdown(){closing=true;if(active){active.j.status='interrupted';kill(active.c);}for(const c of children)kill(c);save();server.close();setTimeout(()=>process.exit(0),1000).unref();}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){server.listen(port,'127.0.0.1',()=>console.log(`Медиа Локально: http://127.0.0.1:${port}`));server.on('error',e=>{console.error(e.message);process.exitCode=1;});process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);}

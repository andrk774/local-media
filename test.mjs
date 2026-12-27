import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {argumentsFor,execute} from './actions-download.mjs';
import {inspectFiles} from './media-files.mjs';
const root=process.cwd();fs.mkdirSync(path.join(root,'data'),{recursive:true});const dir=fs.mkdtempSync(path.join(root,'data','test-'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('Local API, actual download, MP3, duplicates, cancellation, restart',async()=>{
 const sample=path.join(dir,'sample.mp4');
 const gen=spawnSync(path.join(root,'bin','ffmpeg.exe'),['-y','-f','lavfi','-i','color=c=blue:s=160x90:d=2','-f','lavfi','-i','sine=frequency=440:duration=2','-c:v','libx264','-c:a','aac','-shortest',sample],{windowsHide:true});assert.equal(gen.status,0);
 const openRequests=new Set();
 const oldFile={files:[sample],quality:'best'};
 const baseline=await inspectFiles(oldFile);
 assert.equal(baseline.checksums.length,1);
 const bad=path.join(dir,'invalid.mp4');
 fs.writeFileSync(bad,'');
 assert.match((await inspectFiles({files:[bad],quality:'best'})).reason,/пуст/);
 fs.writeFileSync(bad,'not an MP4');
 assert.match((await inspectFiles({files:[bad],quality:'best'})).reason,/медиаданные/);
 assert.match((await inspectFiles({...oldFile,checksums:[{size:1}]})).reason,/размер/);
 let hold=true;
 const media=http.createServer((req,res)=>{
   res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':fs.statSync(sample).size});
   if(hold&&req.url.startsWith('/held-')){
     openRequests.add(res);
     res.once('close',()=>openRequests.delete(res));
     return;
   }
   fs.createReadStream(sample).pipe(res);
 });
 await new Promise(r=>media.listen(0,'127.0.0.1',r));
 const url=`http://127.0.0.1:${media.address().port}/sample.mp4`;
 const base='http://127.0.0.1:18765';let child,token;
 async function start(){child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:'18765',MEDIA_DATA:dir},windowsHide:true,stdio:'ignore'});for(let i=0;i<60;i++){try{const s=await fetch(base+'/api/state').then(r=>r.json());token=s.token;return s;}catch{await sleep(100);}}throw Error('server failed');}
 async function post(route,b,status=200,headers={}){const r=await fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Local-Token':token,...headers},body:JSON.stringify(b)});const d=await r.json();assert.equal(r.status,status,JSON.stringify(d));return d;}
 const state=()=>fetch(base+'/api/state').then(r=>r.json());
 async function waitDone(){for(let i=0;i<150;i++){const s=await state();if(s.jobs.every(j=>!['queued','running'].includes(j.status)))return s;await sleep(200);}throw Error('timeout downloading');}
 try{
 const actionsFolder=path.join(dir,'actions');fs.mkdirSync(actionsFolder);
 const outcome=await execute(argumentsFor(url,'720',actionsFolder,1,root),root,actionsFolder);
 assert.equal(outcome.ok,true,'Actions must accept a direct MP4 without reported height');
 assert(fs.readdirSync(actionsFolder).some(name=>name.endsWith('.mp4')));
 await start();assert.equal((await fetch(base)).status,200);
 await post('settings',{paused:true},403,{'X-Local-Token':'bad'});
 await post('settings',{paused:true},403,{Origin:'https://evil.invalid'});
 await post('add',{items:[{url:'file:///C:/Windows/win.ini'}],quality:'best'},400);
 const missing=path.join(dir,'removed folder');
 await post('settings',{folder:missing,paused:true});
 fs.rmdirSync(missing);
 const failure=await post('folder',{folder:dir},400);
 assert.match(failure.error,/Папка недоступна/);
 await post('settings',{folder:path.join(dir,'files'),paused:true});
 await post('add',{items:[{url,quality:'mp4-540'},{url,quality:'--bad'}],quality:'best'},400);
 await post('add',{items:[{url:url+'  file:///invalid'}],quality:'best'},400);
 await post('add',{items:[{url:Array(101).fill(url).join(' ')}],quality:'best'},400);
 assert.equal((await state()).jobs.length,0,'invalid per-item quality cannot partially queue');
 const info=await post('analyze',{url});assert.equal(info.items.length,1);
 assert.ok(Array.isArray(info.items[0].variants));assert.equal(info.items[0].url,url);
 assert.equal((await post('add',{items:info.items,quality:'best'})).added,1);
 assert.equal((await post('add',{items:info.items,quality:'best'})).added,0);
 assert.equal((await state()).jobs[0].status,'queued');
 await post('job',{action:'youtube-retry',id:(await state()).jobs[0].id,file:'C:/ignored.txt'},400);
 for(const action of ['youtube-chrome-retry','youtube-chrome-open']){
   const id=(await state()).jobs[0].id;
   await post('job',{action,id},400);
   await post('job',{action,id,profile:'other'},400);
   await post('job',{action,id},403,{'X-Local-Token':'bad'});
   await post('job',{action,id},403,{Origin:'https://example.net'});
 }
 await post('settings',{paused:false});let s=await waitDone();assert.equal(s.jobs[0].status,'done',s.jobs[0].error);assert(fs.existsSync(s.jobs[0].files[0]));
 await post('add',{items:info.items,quality:'mp3'});s=await waitDone();assert.equal(s.jobs[1].status,'done',s.jobs[1].error);assert(s.jobs[1].files[0].endsWith('.mp3'));assert(fs.statSync(s.jobs[1].files[0]).size>0);assert(fs.existsSync(s.jobs[0].files[0]),'MP3 must preserve earlier video');
 await post('settings',{paused:true});await post('add',{items:[{url:url+'?cancel'}],quality:'720'});s=await state();await post('job',{id:s.jobs[2].id,action:'cancel'});assert.equal((await state()).jobs[2].status,'cancelled');await post('job',{id:s.jobs[2].id,action:'retry'});
 await post('preview',{url},400);
 await post('settings',{paused:false});
 await waitDone();
 await post('settings',{paused:true});
 const pair=['one','two'].map(name=>new URL(name+'.mp4',url).href);
 const item={url:pair.join(' '.repeat(72)),quality:'mp4-540'};
 assert.equal((await post('add',{items:[item],quality:'best'})).added,2);
 assert.deepEqual((await state()).jobs.slice(-2).map(j=>[j.url,j.title,j.quality]),pair.map(u=>[u,u,'mp4-540']));
 assert.equal((await post('add',{items:[item],quality:'best'})).added,0);
 await post('settings',{paused:false});
 await post('add',{items:info.items,quality:'mp4-1080'});
 s=await waitDone();
 assert.equal(s.jobs.at(-1).status,'done',s.jobs.at(-1).error);
 assert(s.jobs.at(-1).files[0].endsWith('.mp4'));
 assert(fs.statSync(s.jobs.at(-1).files[0]).size>0);
 await post('settings',{paused:true,parallel:4});
 await post('add',{items:[{url:url+'?interrupt'}],quality:'720'});
 const exited=new Promise(r=>child.once('exit',r));await post('stop',{});await exited;
 s=await start();assert.equal(s.jobs[0].status,'done');assert.equal(s.jobs[2].status,'done');assert.equal(s.jobs.at(-1).status,'interrupted');assert.equal(s.folder,path.join(dir,'files'));
 assert.equal(s.parallel,4);
 await post('settings',{parallel:2});
 for(const parallel of [0,5,1.1,'2',null])await post('settings',{parallel},400);
 // Deliberately hold two different real HTTP downloads open at once.
 const held=['a','b','c','d'].map(key=>({url:new URL('held-'+key+'.mp4',url).href}));
 await post('add',{quality:'best',items:held});
 await post('settings',{paused:false});
 const batch=async()=> (await state()).jobs.slice(-4);
 const statuses=async()=> (await batch()).map(j=>j.status);
 const waitRequests=async count=>{
   for(let i=0;i<160&&openRequests.size!==count;i++)await sleep(100);
   assert.equal(openRequests.size,count);
 };
 await waitRequests(2);
 assert.deepEqual(await statuses(),['running','running','queued','queued']);
 await post('settings',{parallel:3});
 await waitRequests(3);
 assert.deepEqual(await statuses(),['running','running','running','queued']);
 await post('settings',{parallel:1,paused:true});
 await post('job',{action:'cancel',id:(await batch())[0].id});
 await waitRequests(2);
 assert.deepEqual(await statuses(),['cancelled','running','running','queued']);
 await post('settings',{paused:false});
 assert.deepEqual(await statuses(),['cancelled','running','running','queued']);
 hold=false;
 for(const res of openRequests)fs.createReadStream(sample).pipe(res);
 await waitDone();
 assert.deepEqual(await statuses(),['cancelled','done','done','done']);
 await post('settings',{paused:true});
 const saved=(await batch())[1],file=saved.files[0];
 assert.match(saved.checksums[0].sha256,/^[0-9a-f]{64}$/);
 assert.equal((await post('job',{action:'verify',id:saved.id})).ok,true);
 const again=()=>post('add',{items:[held[1]],quality:'best'});
 assert.equal((await again()).verified,1);
 const damaged=fs.readFileSync(file);
 damaged[damaged.length-1]^=1;
 fs.writeFileSync(file,damaged);
 assert.equal((await post('job',{action:'verify',id:saved.id})).ok,false);
 assert.equal((await batch())[1].status,'done','manual checks must not start a download');
 const duplicate=await Promise.all([again(),again()]);
 assert.equal(duplicate.reduce((n,out)=>n+out.recovering,0),1);
 assert.deepEqual(await statuses(),['cancelled','queued','done','done']);
 await post('settings',{paused:false});
 await waitDone();
 const restored=(await batch())[1];
 assert.equal(restored.status,'done',restored.error);
 assert.notEqual(restored.files[0],file);
 assert.deepEqual(fs.readFileSync(file),damaged);
 assert.equal((await again()).verified,1);
 await post('settings',{paused:true});
 fs.renameSync(restored.files[0],restored.files[0]+'.moved');
 assert.equal((await again()).recovering,1);
 assert.equal((await batch())[1].status,'queued');
 const mixed=await post('add',{quality:'best',items:[
   {url:url+'?mix',quality:'mp4-540'}, {url:url+'?mix'}, {url:url+'?mix',quality:'mp4-540'}
 ]});
 assert.equal(mixed.added,2);
 assert.deepEqual((await state()).jobs.slice(-2).map(x=>x.quality),['mp4-540','best']);
 console.log('PASS: real MP4 and MP3, parallel downloads, pause and cancel, checksum, missing and changed files, persisted history, CSRF checks');
 }finally{try{const exited=new Promise(r=>child.once('exit',r));await post('stop',{});await exited;}catch{child?.kill();}media.closeAllConnections();await new Promise(r=>media.close(r));}
});

import {youtubeCheck,jobView,authenticatedArgs} from './youtube-check.mjs';
const ref='ySOBZmRlJ_w',watch='https://www.youtube.com/watch?v='+ref;
const warning='WARNING: [youtube] No title found in player responses\n';
const job={url:'https://youtu.be/'+ref+'?si=abc',status:'error',error:warning+'ERROR: [youtube] '+ref+': Sign in to confirm you�re not a bot. Use --cookies'};
test('A YouTube check has a safe watch URL and a readable error, without changing history',()=>{
 for(const apostrophe of ["'",'’','�','&apos;']){
   const reason=job.error.replace('�',apostrophe);
   const failure=youtubeCheck(reason,job.url);
   assert.equal(failure.watchUrl,watch);
   assert.equal(failure.code,'YT_SIGN_IN');
   assert.match(failure.error,/YouTube.+вход/);
   assert.doesNotMatch(failure.error,/WARNING|cookies|�/);
 }
 const view=jobView(job);
 assert.equal(view.watchUrl,watch);
 assert.equal(view.url,job.url);
 assert.equal(job.error.startsWith('WARNING'),true);
 assert.equal(youtubeCheck(warning,watch),null);
 assert.equal(youtubeCheck('ERROR: [youtube] Video unavailable',watch),null);
 for(const url of ['https://youtube.com.invalid/watch?v='+ref,'https://youtu.be@evil.example/'+ref,'https://example.org/', 'javascript:alert(1)', 'https://youtu.be/short','https://youtu.be/'+ref+'Extra']){
   assert.equal(youtubeCheck(job.error,url),null);
 }
 for(const url of [watch,'https://m.youtube.com/shorts/'+ref,'https://www.youtube.com/live/'+ref]){
   assert.equal(youtubeCheck(job.error,url).watchUrl,watch);
 }
 assert.equal(jobView({...job,status:'done'}).watchUrl,undefined);
});
test('Explicit YouTube retry can only target the identified video and an approved local file',()=>{
 assert.deepEqual(authenticatedArgs(job,null),[]);
 assert.deepEqual(authenticatedArgs(job,'C:\\Example Dir\\own.txt'),['--cookies','C:\\Example Dir\\own.txt']);
 assert.throws(()=>authenticatedArgs({...job,url:'https://example.org'},'C:\\Example Dir\\own.txt'));
 assert.throws(()=>authenticatedArgs({...job,status:'done'},'C:\\Example Dir\\own.txt'));
 for(const file of ['cookies.txt','\\\\server\\user\\cookies.txt','C:\\data\\config.json','https://example.org/file.txt'])assert.throws(()=>authenticatedArgs(job,file));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {argumentsFor,execute} from './actions-download.mjs';
const root=process.cwd();fs.mkdirSync(path.join(root,'data'),{recursive:true});const dir=fs.mkdtempSync(path.join(root,'data','test-'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('Local API, actual download, MP3, duplicates, cancellation, restart',async()=>{
 const sample=path.join(dir,'sample.mp4');
 const gen=spawnSync(path.join(root,'bin','ffmpeg.exe'),['-y','-f','lavfi','-i','color=c=blue:s=160x90:d=2','-f','lavfi','-i','sine=frequency=440:duration=2','-c:v','libx264','-c:a','aac','-shortest',sample],{windowsHide:true});assert.equal(gen.status,0);
 const media=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':fs.statSync(sample).size});fs.createReadStream(sample).pipe(res);});await new Promise(r=>media.listen(0,'127.0.0.1',r));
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
 await post('settings',{folder:path.join(dir,'files'),paused:true});
 const info=await post('analyze',{url});assert.equal(info.items.length,1);
 assert.equal((await post('add',{items:info.items,quality:'best'})).added,1);
 assert.equal((await post('add',{items:info.items,quality:'best'})).added,0);
 assert.equal((await state()).jobs[0].status,'queued');
 await post('settings',{paused:false});let s=await waitDone();assert.equal(s.jobs[0].status,'done',s.jobs[0].error);assert(fs.existsSync(s.jobs[0].files[0]));
 await post('add',{items:info.items,quality:'mp3'});s=await waitDone();assert.equal(s.jobs[1].status,'done',s.jobs[1].error);assert(s.jobs[1].files[0].endsWith('.mp3'));assert(fs.statSync(s.jobs[1].files[0]).size>0);assert(fs.existsSync(s.jobs[0].files[0]),'MP3 must preserve earlier video');
 await post('settings',{paused:true});await post('add',{items:[{url:url+'?cancel'}],quality:'720'});s=await state();await post('job',{id:s.jobs[2].id,action:'cancel'});assert.equal((await state()).jobs[2].status,'cancelled');await post('job',{id:s.jobs[2].id,action:'retry'});
 const exited=new Promise(r=>child.once('exit',r));await post('stop',{});await exited;
 s=await start();assert.equal(s.jobs[0].status,'done');assert.equal(s.jobs[2].status,'interrupted');assert.equal(s.folder,path.join(dir,'files'));
 console.log('PASS: real MP4 and MP3, persisted history, queue, cancellation/retry, CSRF checks');
 }finally{try{const exited=new Promise(r=>child.once('exit',r));await post('stop',{});await exited;}catch{child?.kill();}await new Promise(r=>media.close(r));}
});

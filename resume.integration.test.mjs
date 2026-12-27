// Local HTTP server and a disposable queue. No user profile or network needed.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {setTimeout as sleep} from 'node:timers/promises';

const root=fileURLToPath(new URL('.',import.meta.url));
const host='127.0.0.1';
const sha=buf=>createHash('sha256').update(buf).digest('hex');
async function waitUntil(check,description){
  for(let i=0;i<240;i++){
    const result=await check();
    if(result)return result;
    await sleep(100);
  }
  throw Error('Timeout: '+description);
}
async function listen(server){
  server.listen(0,host);
  await once(server,'listening');
  return server.address().port;
}

test('Local downloads: partial files, restart, HTTP ranges and batch limits',async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'local-media-resume-'));
  const folder=path.join(temp,'Видео тест 01');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(temp,'state.json'),JSON.stringify({folder,paused:false,jobs:[]}));
  const source=path.join(temp,'input.mp4');
  execFileSync(path.join(root,'bin','ffmpeg.exe'),[
    '-nostdin','-v','error','-f','lavfi','-i','testsrc2=s=640x360:r=30:d=5',
    '-c:v','libx264','-threads','2','-preset','ultrafast','-crf','19','-movflags','+faststart',source
  ],{windowsHide:true,timeout:30000});
  const file=fs.readFileSync(source);
  // Append an empty ISO BMFF free box to distinguish the second video by hash.
  const second=Buffer.concat([file,Buffer.from([0,0,0,8,102,114,101,101])]);
  const cut=256*1024;
  assert.ok(file.length>cut*2);
  let hold=true,range=true;
  const offsets=[];
  const sourceServer=http.createServer((req,res)=>{
    if(req.url==='/list'||req.url==='/direct'){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      return res.end('<html><head><title>Local playlist</title></head><body>'+
        '<video src="/first.mp4"></video><video src="/second.mp4"></video></body></html>');
    }
    const bytes=req.url==='/second.mp4'?second:file;
    const offset=Number(/^bytes=(\d+)-/.exec(req.headers.range||'')?.[1]||0);
    const start=range?offset:0;
    if(start>=bytes.length){res.writeHead(416).end();return;}
    if(offset)offsets.push(offset);
    const headers={'Content-Type':'video/mp4','Content-Length':bytes.length-start};
    if(range)headers['Accept-Ranges']='bytes';
    if(start)headers['Content-Range']='bytes '+start+'-'+(bytes.length-1)+'/'+bytes.length;
    res.writeHead(start?206:200,headers);
    if(req.method==='HEAD')return res.end();
    if(hold)res.write(bytes.subarray(start,start+cut));
    else res.end(bytes.subarray(start));
  });
  const origin='http://'+host+':'+await listen(sourceServer);
  const reserve=http.createServer();
  const port=await listen(reserve);
  await new Promise(resolve=>reserve.close(resolve));
  let child,token;
  const api='http://'+host+':'+port+'/api/';
  const state=()=>fetch(api+'state').then(r=>r.json());
  async function post(route,body,status=200){
    const res=await fetch(api+route,{method:'POST',headers:{'Content-Type':'application/json','X-Local-Token':token},body:JSON.stringify(body)});
    const result=await res.json();
    assert.equal(res.status,status,JSON.stringify(result));
    return result;
  }
  async function boot(){
    child=spawn(process.execPath,['server.mjs'],{
      cwd:root,env:{...process.env,PORT:String(port),MEDIA_DATA:temp},windowsHide:true,stdio:'ignore'});
    const info=await waitUntil(()=>state().catch(()=>null),'service startup');
    assert.equal(info.folder,folder);
    assert.ok(info.ready);
    token=info.token;
  }
  async function stop(){
    if(child&&child.exitCode===null){
      const exited=once(child,'exit');
      await post('stop',{});
      await exited;
    }
  }
  t.after(async()=>{
    try{await stop();}finally{
      sourceServer.closeAllConnections();
      sourceServer.close();
      assert.equal(path.dirname(path.resolve(temp)),path.resolve(os.tmpdir()));
      assert.match(path.basename(temp),/^local-media-resume-[a-z0-9]{6}$/i);
      fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  });
  await boot();
  for(const allowed of [true,false]){
    await t.test(allowed?'Restart with a Range-capable source':'Retry cancelled transfer when server ignores Range',async()=>{
      range=allowed;
      hold=true;
      offsets.length=0;
      const url=origin+(allowed?'/range.mp4':'/restart.mp4');
      const current=async()=> (await state()).jobs.find(j=>j.url===url);
      await post('add',{quality:'best',items:[{url}]});
      const part=await waitUntil(async()=>{
        const j=await current();
        assert.notEqual(j.status,'error',j.error);
        const name=fs.readdirSync(folder).find(f=>f.endsWith('.part'));
        if(!name)return;
        const full=path.join(folder,name);
        if(fs.readFileSync(full).length>=cut/2)return full;
      },'partial file');
      const id=(await current()).id;
      if(allowed){
        await stop();
        await boot();
        assert.equal((await current()).status,'interrupted');
      }else{
        await post('job',{id,action:'cancel'});
        assert.equal((await current()).status,'cancelled');
      }
      await sleep(350);
      const partial=fs.readFileSync(part);
      assert.deepEqual(partial,file.subarray(0,partial.length));
      assert.ok(partial.length>0&&partial.length<file.length);
      hold=false;
      await post('job',{id,action:'retry'});
      const job=await waitUntil(async()=>{
        const j=await current();
        assert.notEqual(j.status,'error',j.error);
        return j.status==='done'&&j;
      },'completed retry');
      assert.equal(job.checksums[0].sha256,sha(file));
      assert.equal(sha(fs.readFileSync(job.files[0])),sha(file));
      assert.equal(fs.existsSync(part),false);
      assert.ok(offsets.includes(partial.length),'expected resume at '+partial.length+', received '+offsets);
      console.log('Range requested at byte',partial.length,'of',file.length,'accepted',allowed,'hash matches');
    });
  }
  await t.test('Direct adds do not expand an entire HTML playlist',async()=>{
    hold=false;
    const url=origin+'/direct';
    await post('add',{quality:'best',items:[{url}]});
    const job=await waitUntil(async()=>{
      const j=(await state()).jobs.at(-1);
      assert.notEqual(j.status,'error',j.error);
      return j.status==='done'&&j;
    },'first video only');
    assert.equal(job.files.length,1);
    assert.equal(job.checksums[0].sha256,sha(file));
    const first=await post('add',{quality:'best',items:[{url,playlistIndex:1}]});
    assert.equal(first.added,0);
    assert.equal(first.verified,1);
  });
  await t.test('Select only the second video from a shared HTML playlist and deduplicate it',async()=>{
    hold=false;
    const result=await post('analyze',{url:origin+'/list'});
    assert.equal(result.playlist,true);
    assert.deepEqual(result.items.map(i=>[i.url,i.playlistIndex]),[[origin+'/list',1],[origin+'/list',2]]);
    for(const playlistIndex of [0,101,'1,2',1.2,null]){
      await post('add',{quality:'best',items:[{url:origin+'/list',playlistIndex}]},400);
    }
    await post('add',{quality:'best',items:[result.items[1]]});
    const job=await waitUntil(async()=>{
      const j=(await state()).jobs.at(-1);
      assert.notEqual(j.status,'error',j.error);
      return j.status==='done'&&j;
    },'selected playlist video');
    assert.equal(job.files.length,1);
    assert.equal(job.checksums[0].sha256,sha(second));
    assert.equal(job.playlistIndex,2);
    await post('settings',{paused:true});
    const repeat=await post('add',{quality:'best',items:result.items});
    assert.equal(repeat.added,1);
    assert.equal(repeat.verified,1);
    assert.equal((await state()).jobs.at(-1).playlistIndex,1);
    assert.equal((await state()).jobs.filter(j=>j.url===origin+'/list').length,2);
  });
  await t.test('100 URLs accepted, 101 rejected atomically and aliases deduplicated',async()=>{
    await post('settings',{paused:true});
    const items=Array.from({length:100},(_,n)=>({url:origin+'/batch-'+n+'.mp4'}));
    const count=(await state()).jobs.length;
    await post('add',{quality:'best',items:[...items,items[0]]},400);
    assert.equal((await state()).jobs.length,count);
    assert.equal((await post('add',{quality:'best',items})).added,100);
    const aliases=['https://youtu.be/zz0XX00YY12','https://www.youtube.com/watch?v=zz0XX00YY12','https://youtube.com/shorts/zz0XX00YY12'];
    assert.equal((await post('add',{quality:'best',items:aliases.map(url=>({url}))})).added,1);
    assert.equal((await state()).jobs.length,count+101);
  });
});

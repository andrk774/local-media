import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {once} from 'node:events';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';

const root=import.meta.dirname;
const host='127.0.0.1';

async function until(pred,message){
  for(let i=0;i<300;i++){
    if(await pred())return;
    await wait(100);
  }
  throw Error(message);
}

function sample(home,color){
  const filename=path.join(home,color+'.mp4');
  const made=spawnSync(path.join(root,'bin','ffmpeg.exe'),[
    '-v','error','-f','lavfi','-i','color=c='+color+':s=80x60:d=1',
    '-c:v','libx264','-pix_fmt','yuv420p',filename
  ],{windowsHide:true});
  assert.equal(made.status,0,made.stderr?.toString());
  return fs.readFileSync(filename);
}

test('Local queue edge cases with real yt-dlp and generated MP4s',async t=>{
  const data=path.join(root,'data');
  fs.mkdirSync(data,{recursive:true});
  const home=fs.mkdtempSync(path.join(data,'qa-edge-'));
  const folder=path.join(home,'files');
  fs.mkdirSync(folder);
  const red=sample(home,'red'),blue=sample(home,'blue');
  assert.ok(!red.equals(blue));
  fs.writeFileSync(path.join(home,'state.json'),JSON.stringify({jobs:[],folder,paused:false,parallel:1}));

  const held=new Set();
  let unavailable=true;
  const source=http.createServer((req,res)=>{
    if(req.url.startsWith('/offline/')&&unavailable){
      res.writeHead(404);
      res.end();
      return;
    }
    if(req.url.startsWith('/busy/')){
      held.add(res);
      res.once('close',()=>held.delete(res));
      return;
    }
    const bytes=req.url.startsWith('/blue/')?blue:red;
    res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':bytes.length});
    res.end(bytes);
  });
  await new Promise(resolve=>source.listen(0,host,resolve));
  const origin='http://'+host+':'+source.address().port;
  const port='18883';
  const base='http://'+host+':'+port+'/api/';
  const child=spawn(process.execPath,['server.mjs'],{
    cwd:root,env:{...process.env,MEDIA_DATA:home,PORT:port},stdio:'ignore',windowsHide:true
  });
  t.after(async()=>{
    source.closeAllConnections();
    source.close();
    if(child.exitCode===null){
      const exit=once(child,'exit');
      child.kill();
      await exit;
    }
  });
  const state=()=>fetch(base+'state').then(r=>r.json());
  await until(async()=>{
    if(child.exitCode!==null)throw Error('Isolated test server did not start');
    return state().catch(()=>null);
  },'Isolated test server timed out');
  const init=await state();
  assert.equal(init.folder,folder,'Never operate on a different service');
  async function post(route,body,status=200){
    const res=await fetch(base+route,{
      method:'POST',headers:{'Content-Type':'application/json','X-Local-Token':init.token},
      body:JSON.stringify(body)
    });
    const out=await res.json();
    assert.equal(res.status,status,JSON.stringify(out));
    return out;
  }
  const add=(...links)=>post('add',{items:links.map(link=>({url:origin+link})),quality:'best'});
  const idle=()=>until(async()=>!(await state()).jobs.some(j=>['running','queued'].includes(j.status)),'Queue did not drain');
  const job=async suffix=>(await state()).jobs.find(j=>j.url===origin+suffix);
  const action=(j,action)=>post('job',{id:j.id,action});

  for(const parallel of [1,2]){
    await t.test('Same basename from different URLs keeps both files at parallel='+parallel,async()=>{
      await post('settings',{parallel});
      const paths=['/red/sample-'+parallel+'.mp4','/blue/sample-'+parallel+'.mp4'];
      assert.equal((await add(...paths)).added,2);
      await idle();
      const [first,second]=await Promise.all(paths.map(job));
      assert.equal(first.status,'done',first.error);
      assert.equal(second.status,'done',second.error);
      assert.notEqual(first.files[0],second.files[0],'URLs must not share an output filename');
      assert.ok(fs.readFileSync(first.files[0]).equals(red),'Wrong contents for the red video');
      assert.ok(fs.readFileSync(second.files[0]).equals(blue),'Wrong contents for the blue video');
      const repeat=await add(...paths);
      assert.equal(repeat.added,0);
      assert.equal(repeat.verified,2);
    });
  }

  await t.test('HTTP 404 releases a slot and can be retried after the source returns',async()=>{
    await post('settings',{parallel:1});
    await add('/offline/missing.mp4','/red/after.mp4');
    await idle();
    const failed=await job('/offline/missing.mp4');
    assert.equal(failed.status,'error');
    assert.equal((await job('/red/after.mp4')).status,'done');
    unavailable=false;
    await action(failed,'retry');
    await idle();
    assert.equal((await job('/offline/missing.mp4')).status,'done');
  });

  await t.test('Cancel closes a stalled connection and lets the next job start',async()=>{
    await post('settings',{parallel:1});
    await add('/busy/cancel.mp4','/red/next.mp4');
    await until(()=>held.size>0,'Missing connection to the held test URL');
    const current=await job('/busy/cancel.mp4');
    assert.equal((await job('/red/next.mp4')).status,'queued');
    await action(current,'cancel');
    await idle();
    assert.equal((await job('/busy/cancel.mp4')).status,'cancelled');
    assert.equal((await job('/red/next.mp4')).status,'done');
    assert.equal(held.size,0);
  });

  await t.test('Retry uses the corrected destination after a directory failure before transfer',async()=>{
    const blocked=path.join(home,'unavailable');
    await post('settings',{folder:blocked,paused:true});
    await add('/red/path.mp4');
    // Simulate an unavailable directory without changing any ACL or using a system folder.
    fs.rmdirSync(blocked);
    fs.writeFileSync(blocked,'test placeholder');
    await post('settings',{paused:false});
    await idle();
    const failed=await job('/red/path.mp4');
    assert.equal(failed.status,'error');
    await post('settings',{folder});
    await action(failed,'retry');
    await idle();
    const retried=await job('/red/path.mp4');
    assert.equal(retried.status,'done',retried.error);
    assert.equal(path.dirname(retried.files[0]),folder);
    assert.ok(fs.readFileSync(retried.files[0]).equals(red));
    assert.equal(fs.readFileSync(blocked,'utf8'),'test placeholder');
  });
});

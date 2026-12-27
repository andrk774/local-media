import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {chromeForYouTube} from './youtube-check.mjs';

// Replace only the downloader in the isolated server process. No browser,
// network request to a video site, real cookie file or user profile is needed.
function simulateDownload(childProcess,files,syncBuiltinESMExports){
  const {spawn}=childProcess;
  childProcess.spawn=(exe,args,options)=>{
    if(!exe.endsWith('yt-dlp.exe'))throw Error('Unexpected subprocess');
    const mode=args.includes('--cookies-from-browser')?'chrome':'plain';
    const url=args.at(-1);
    files.appendFileSync(process.env.TEST_TRACE,JSON.stringify({mode,url})+'\n');
    return spawn(process.execPath,['-e',
      'const fs=require("node:fs");const finish=()=>{console.error("database is locked TEST_PRIVATE_TEXT");process.exit(1)};'+
      'if(process.argv[1]==="plain")finish();else setInterval(()=>{if(fs.existsSync(process.env.TEST_RELEASE))finish()},30);',mode],options);
  };
  syncBuiltinESMExports();
}

test('Chrome retry is exclusive, scoped to the selected video and never inherited by queued jobs',{timeout:20000},async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'lm-auth-'));
  const trace=path.join(data,'test.jsonl'),release=path.join(data,'release');
  const url='https://youtu.be/AbCdEfG1234?list=ignored';
  const job={id:'a',url,folder:data,status:'error',quality:'best',error:'YT_SIGN_IN',files:[]};
  const jobs=[job,{...job,id:'b',url:'https://youtu.be/GhIjKlM5678'}];
  const filename=path.join(data,'state.json');
  fs.writeFileSync(filename,JSON.stringify({folder:data,paused:true,parallel:4,jobs}));
  const dir=path.join(data,'LocalMedia','YouTube-Chrome');
  chromeForYouTube(dir).launchOptions(job);
  fs.mkdirSync(path.join(dir,'Default'));
  fs.writeFileSync(path.join(dir,'Default','Preferences'),'{}');
  const fixture=path.join(data,'stub.mjs');
  fs.writeFileSync(fixture,"import childProcess from 'node:child_process';import files from 'node:fs';"+
    "import {syncBuiltinESMExports} from 'node:module';("+simulateDownload.toString()+")(childProcess,files,syncBuiltinESMExports);");
  const server=spawn(process.execPath,['--import',pathToFileURL(fixture).href,'server.mjs'],{windowsHide:true,stdio:'ignore',
    env:{...process.env,LOCALAPPDATA:data,MEDIA_DATA:data,PORT:'18887',TEST_TRACE:trace,TEST_RELEASE:release}});
  t.after(async()=>{
    fs.writeFileSync(release,'');
    if(server.exitCode===null){const exit=once(server,'exit');server.kill();await exit;}
    assert.equal(path.dirname(path.resolve(data)),path.resolve(os.tmpdir()));
    assert.match(path.basename(data),/^lm-auth-[a-z0-9]{6}$/i);
    fs.rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const api='http://127.0.0.1:18887/api/';
  const state=()=>fetch(api+'state').then(r=>r.json());
  async function until(check){
    for(let i=0;i<100;i++){
      const s=await state().catch(()=>null);
      if(s){assert.equal(s.folder,data);if(check(s))return s;}
      await sleep(50);
    }
    assert.fail('Timed out waiting for isolated queue');
  }
  const {token}=await until(()=>true);
  async function post(route,body,status=200){
    const r=await fetch(api+route,{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json','X-Local-Token':token}});
    assert.equal(r.status,status,await r.text());
  }
  const retry=id=>({action:'youtube-chrome-retry',id});
  await post('job',retry('a'),400);
  await post('settings',{paused:false});
  await post('job',retry('a'));
  await post('job',retry('b'),400);
  const plain='https://example.invalid/offline.mp4';
  await post('add',{items:[{url:plain}],quality:'best'});
  assert.deepEqual((await state()).jobs.map(j=>j.status),['running','error','queued']);
  const attempts=()=>fs.readFileSync(trace,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(attempts(),[{mode:'chrome',url:'https://www.youtube.com/watch?v=AbCdEfG1234'}]);
  fs.writeFileSync(release,'');
  const result=await until(s=>s.jobs.every(j=>j.status==='error'));
  assert.match(result.jobs[0].error,/Закройте окно Chrome/);
  const saved=JSON.parse(fs.readFileSync(filename,'utf8'));
  assert.equal(saved.jobs[0].error,'YT_CHROME_BUSY');
  assert.doesNotMatch(JSON.stringify(saved.jobs[0]),/TEST_PRIVATE_TEXT|cookies-from-browser|YouTube-Chrome/);
  assert.deepEqual(attempts().slice(1),[{mode:'plain',url:plain}]);
});

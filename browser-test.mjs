import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';

const localPackage=path.resolve('outputs/qa/node_modules/playwright/package.json');
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE ||
  (fs.existsSync(localPackage)?localPackage:path.join(process.env.APPDATA,'npm/node_modules/playwright/package.json')));
const {chromium}=require('playwright');
const base='http://127.0.0.1:18881';
fs.mkdirSync('data',{recursive:true});
const data=fs.mkdtempSync(path.resolve('data','ui-check-'));
fs.writeFileSync(path.join(data,'state.json'),JSON.stringify({folder:data,paused:false,jobs:[]}));
const child=spawn(process.execPath,['server.mjs'],{
  env:{...process.env,PORT:'18881',MEDIA_DATA:data},windowsHide:true,stdio:'ignore'
});
let browser;
try{
  const state=()=>fetch(base+'/api/state').then(r=>r.json());
  for(let i=0;i<50&&child.exitCode===null;i++){
    if((await state().catch(()=>null))?.folder===data)break;
    await sleep(100);
  }
  assert.equal((await state()).folder,data,'an isolated local server must be running');
  browser=await chromium.launch({channel:'chrome',headless:true});
  const p=await browser.newPage({viewport:{width:1440,height:1100}});
  p.setDefaultTimeout(5000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const playlist='https://www.youtube.com/playlist?list=offline';
  const tracks=['first','second','third'].map((name,i)=>({
    title:name,url:playlist,playlistIndex:i+1,duration:180
  }));
  await p.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==base){errors.push('Unexpected origin '+url.origin);return route.abort();}
    if(url.pathname==='/api/analyze'){
      if(req.postDataJSON().url!==playlist)return route.abort();
      return route.fulfill({json:{playlist:true,items:tracks}});
    }
    if(url.pathname==='/api/add'&&req.postDataJSON().items.some(x=>x.url.startsWith('https:'))){
      // The playlist scenario must only ever enqueue while paused.
      if(!(await state()).paused){errors.push('queue is not paused');return route.abort();}
    }
    return route.continue();
  });

  await p.goto(base);
  const empty=p.getByText('Здесь появятся ваши загрузки.',{exact:false});
  const pause=p.getByRole('button',{name:'Приостановить очередь'});
  const resume=p.getByRole('button',{name:'Продолжить очередь'});
  await empty.waitFor();
  await pause.click();
  await resume.waitFor();
  await resume.click();
  await pause.waitFor();
  await p.locator('#direct').click();
  await p.getByText('Вставьте хотя бы одну ссылку',{exact:true}).waitFor();
  await p.locator('#links').fill('file:///C:/Windows/win.ini');
  await p.locator('#direct').click();
  await p.getByText('Нужна ссылка HTTP или HTTPS без пароля',{exact:true}).waitFor();
  await p.reload();
  await empty.waitFor();

  // Select just two playlist videos and check their actual isolated queue.
  await pause.click();
  await resume.waitFor();
  await p.locator('#links').fill(playlist);
  await p.locator('#quality').selectOption('mp3');
  await p.locator('#analyze').click();
  await p.locator('#items .result').nth(2).waitFor();
  await p.locator('#items input').nth(1).uncheck();
  assert(await p.locator('#all').evaluate(input=>input.indeterminate));
  await p.locator('#add').click();
  await p.locator('.job').nth(1).waitFor();
  const jobs=(await state()).jobs;
  assert.deepEqual(jobs.map(j=>[j.title,j.quality,j.status]),[['first','mp3','queued'],['third','mp3','queued']]);
  assert.deepEqual(jobs.map(j=>j.playlistIndex),[1,3]);
  const first=p.locator('#job-'+jobs[0].id);
  await first.getByRole('button',{name:'Отменить'}).click();
  await first.getByRole('button',{name:'Повторить'}).waitFor();
  assert.deepEqual((await state()).jobs.map(j=>j.status),['cancelled','queued']);
  await first.getByRole('button',{name:'Повторить'}).click();
  await first.getByRole('button',{name:'Отменить'}).waitFor();
  assert.deepEqual((await state()).jobs.map(j=>j.status),['queued','queued']);
  for(const width of [1440,390,320]){
    await p.setViewportSize({width,height:900});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width);
    if(process.env.TEST_PREVIEW){
      fs.mkdirSync('outputs',{recursive:true});
      await p.screenshot({path:'outputs/queue-'+width+'.png',fullPage:true});
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: Chrome isolated queue, pause/resume, validation, playlist selection, MP3 choice, cancel/retry, desktop and mobile widths');
} finally {
  await browser?.close();
  if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}
}

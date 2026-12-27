import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';

const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||path.join(process.env.APPDATA,'npm/node_modules/playwright/package.json'));
const {chromium}=require('playwright');
const base='http://127.0.0.1:18768';
const vk='https://vkvideo.ru/video-156842705_456239180';
const ig='https://www.instagram.com/reel/Ab12x/';
const tt='https://www.tiktok.com/@example/video/7719159307417193761';
const data=fs.mkdtempSync(path.resolve('data','browser-'));
fs.writeFileSync(path.join(data,'state.json'),JSON.stringify({paused:true,folder:data,jobs:[]}));
const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:'18768',MEDIA_DATA:data},windowsHide:true,stdio:'ignore'});
let browser;
try {
  const state=()=>fetch(base+'/api/state').then(r=>r.json());
  for(let n=0;n<50;n++){
    if((await state().catch(()=>null))?.folder===data)break;
    await sleep(100);
  }
  assert.equal((await state()).folder,data);
  browser=await chromium.launch({channel:'chrome',headless:true});
  const p=await browser.newPage({viewport:{width:1300,height:940}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(4000);
  // Keep real queue requests in a paused, isolated service. Replace external metadata only.
  await p.route('**/api/analyze',async r=>{
    const {url}=r.request().postDataJSON();
    if(url===ig)return r.fulfill({status:400,json:{error:'Видео недоступно'}});
    if(url===tt)await sleep(150);
    return r.fulfill({json:{items:[{title:url===vk?'Ледяной город':'Рассвет',url,author:'Мастерская',duration:3661,
      variants:[{width:1280,height:720,fps:60,bytes:15728640},{width:960,height:540,fps:30,bytes:null}]}]}});
  });
  await p.goto(base+'/#'+new URLSearchParams({video:vk+'?list=abc',quality:'mp4-1080'}));
  await p.waitForFunction(()=>document.querySelector('#folder').value.length>0);
  assert.equal(await p.locator('#links').inputValue(),vk);
  assert.equal(await p.locator('#quality').inputValue(),'mp4-1080');
  assert.match(await p.locator('#preview').innerText(),/VK Видео/i);
  assert.equal((await state()).jobs.length,0);
  assert.equal(await p.locator('#parallel').inputValue(),'2');
  await p.locator('#parallel').selectOption('3');
  await p.waitForFunction(()=>!document.querySelector('#parallel').disabled);
  assert.equal((await state()).parallel,3);
  await p.locator('#links').fill(vk+' '.repeat(72)+ig+'\n'+tt);
  assert(await p.locator('#preview').isHidden());
  await p.locator('#analyze').click();
  await p.waitForFunction(()=>!document.querySelector('#analyze').disabled);
  assert.equal(await p.locator('#items .result').count(),2,'keep valid links after one fails');
  assert.match(await p.locator('#message').innerText(),/Видео недоступно/);
  assert.match(await p.locator('#items').innerText(),/1:01:01/);
  const picks=p.locator('#items select');
  const formatText=await picks.first().locator('option[value=mp4-720]').textContent();
  assert.match(formatText,/1280\s*×\s*720/);
  assert.match(formatText,/15.*МБ/);
  assert.doesNotMatch(await picks.first().locator('option[value=mp4-540]').textContent(),/МБ/);
  await picks.first().selectOption('mp4-540');
  for(const width of [1300,390,320]){
    await p.setViewportSize({width,height:950});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width);
  }
  await p.locator('#add').click();
  await p.waitForFunction(()=>document.querySelectorAll('.job').length===2);
  assert.deepEqual((await state()).jobs.map(j=>[j.url,j.quality,j.status]),[[vk,'mp4-540','queued'],[tt,'mp4-1080','queued']]);
  assert.equal(await p.locator('#pending').textContent(),'2');
  assert.equal(await p.locator('#running').textContent(),'0');
  await p.locator('#all').uncheck();
  assert(await p.locator('#direct').isDisabled(),'direct must not queue unselected rows');
  await p.locator('#items input').first().check();
  await picks.first().selectOption('mp4-720');
  await p.locator('#direct').click();
  await p.waitForFunction(()=>document.querySelectorAll('.job').length===3);
  const jobs=(await state()).jobs;
  assert.deepEqual(jobs.slice(2).map(j=>[j.url,j.quality]),[[vk,'mp4-720']]);
  await p.locator('#links').fill(tt);
  await p.locator('#analyze').click();
  await p.locator('#links').fill(vk);
  await p.waitForTimeout(350);
  assert(await p.locator('#results').isHidden(),'discard stale responses');
  const links=['https://www.youtube.com/watch?v=AbCdEfG1234','https://www.youtube.com/watch?v=GhIjKlM5678'];
  const pasted=links.join(' '.repeat(72));
  await p.locator('#links').fill(pasted);
  assert.match(await p.locator('#link-count').innerText(),/2$/);
  assert(await p.locator('#preview').isHidden());
  await p.locator('#direct').click();
  await p.waitForFunction(()=>document.querySelectorAll('.job').length===5);
  assert.deepEqual((await state()).jobs.slice(3).map(j=>[j.url,j.title]),links.map(url=>[url,url]));
  await p.evaluate(text=>Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>text}}),pasted);
  await p.locator('#paste').click();
  assert.equal(await p.locator('#links').inputValue(),links.join('\n'));
  await p.locator('#direct').click();
  await p.waitForFunction(()=>document.querySelector('#message').textContent.includes('очередь — 0'));
  assert.equal((await state()).jobs.length,5);
  assert.deepEqual(errors,[]);
  await p.locator('#links').fill(Array(101).fill(links[0]).join('\t'));
  await p.locator('#direct').click();
  assert.match(await p.locator('#message').innerText(),/Не более 100/);
  assert.equal((await state()).jobs.length,5);
  const view=await state();
  Object.assign(view.jobs[3],{status:'error',code:'YT_SIGN_IN',watchUrl:links[0],
    error:'YouTube требует подтверждения входа.',finished:'2026-12-26T08:46:40.224Z'});
  Object.assign(view.jobs[4],{status:'error',code:'YT_SIGN_IN',watchUrl:links[1],
    error:'Chrome или Windows защитили данные входа.'});
  const actions=[];
  await p.route('**/api/state',r=>r.fulfill({json:view}));
  await p.route('**/api/job',r=>{
    actions.push(r.request().postDataJSON().action);
    return r.fulfill({json:{ok:true}});
  });
  await p.reload();
  const card=p.locator('#job-'+view.jobs[3].id);
  assert.match(await card.innerText(),/Последняя попытка · .*?\d\d:\d\d/);
  assert.match(await card.innerText(),/YouTube запросил/);
  assert.match(await p.locator('#job-'+view.jobs[4].id).innerText(),/Chrome или Windows защитили/);
  await card.getByRole('button',{name:'Войти в Chrome',exact:true}).click();
  await p.waitForFunction(()=>document.body.innerText.includes('Если в YouTube виден ваш профиль'));
  assert.deepEqual(actions,['youtube-chrome-open']);
  const retry=card.getByRole('button',{name:'Скачать с входом Chrome',exact:true});
  const fileRetry=card.getByRole('button',{name:'Повторить с файлом входа',exact:true});
  for(const button of [retry,fileRetry]){
    const dialog=p.waitForEvent('dialog');
    const click=button.click();
    const confirmation=await dialog;
    assert.equal(confirmation.type(),'confirm');
    await confirmation.dismiss();
    await click;
    assert.deepEqual(actions,['youtube-chrome-open']);
  }
  const prompt=p.waitForEvent('dialog');
  const click=retry.click();
  const selected=await prompt;
  assert.ok(selected.message().includes(links[0]));
  await selected.accept();
  await click;
  await p.waitForFunction(()=>document.body.innerText.includes('Загрузка запущена.'));
  assert.deepEqual(actions,['youtube-chrome-open','youtube-chrome-retry']);
  assert.deepEqual(errors,[]);
  console.log('PASS: multi-link input, paste, deduplication, limit, site import, partial failure, per-item formats, real paused queue, stale responses, phone widths, mocked sign-in confirmations');
} finally {
  await browser?.close();
  if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}
}

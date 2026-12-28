import {createRequire} from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||path.join(process.env.APPDATA,'npm/node_modules/playwright/package.json'));
const {chromium}=require('playwright');
const dir=path.resolve('chrome-extension');
const context=await chromium.launchPersistentContext('',{
  headless:true,executablePath:process.env.TEST_CHROMIUM||chromium.executablePath(),
  args:['--disable-extensions-except='+dir,'--load-extension='+dir],
  ignoreDefaultArgs:['--disable-extensions'],viewport:{width:1370,height:1024}
});
try {
  const errors=[],writes=[],unexpected=[];
  // The extension opens a fixed origin. Serve it entirely from fixtures and
  // the working tree, even when a real download service is listening there.
  const originApp='http://127.0.0.1:8765';
  const staticFiles=new Map([
    ['/','public/index.html'],['/style.css','public/style.css'],
    ['/app.js','public/app.js'],['/youtube.js','public/youtube.js'],
    ['/playback.js','public/playback.js'],['/playback-state.js','public/playback-state.js'],
    ['/chrome-extension/platforms.js','chrome-extension/platforms.js']
  ]);
  context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
  await context.route('**/*',r=>{
    const req=r.request();
    const url=new URL(req.url());
    if(url.protocol==='chrome-extension:'||url.protocol==='chrome:')return r.continue();
    if(url.pathname==='/favicon.ico')return r.fulfill({status:204});
    if(url.origin==='https://www.youtube.com'&&req.isNavigationRequest())
      return r.fulfill({contentType:'text/html',body:'<html><meta charset="utf-8"><body><ytd-watch-metadata><div id="actions"></div></ytd-watch-metadata></body></html>'});
    if(url.origin==='https://i.ytimg.com')return r.fulfill({
      contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="green"/></svg>'
    });
    if(url.origin!==originApp){unexpected.push(url.origin);return r.abort();}
    if(req.method()==='GET'&&staticFiles.has(url.pathname))return r.fulfill({path:staticFiles.get(url.pathname)});
    if(url.pathname==='/api/state'&&req.method()==='GET')return r.fulfill({json:{
      ready:true,paused:true,parallel:2,folder:'C:/files',token:'qa',
      jobs:[{id:'login',quality:'best',url:'https://youtu.be/ySOBZmRlJ_w?si=xyz',watchUrl:'https://www.youtube.com/watch?v=ySOBZmRlJ_w',title:'Example',status:'error',error:'YouTube требует входа.',code:'YT_SIGN_IN'}]
    }});
    if(url.pathname==='/api/preview')return r.fulfill({json:{id:'ySOBZmRlJ_w',title:'Preview fixture',author:'Fixture'}});
    if(url.pathname==='/api/add'&&req.method()==='POST'){
      writes.push(req.postDataJSON());
      return r.fulfill({status:200,json:{added:1}});
    }
    unexpected.push(url.pathname);
    return r.abort();
  });
  const p=await context.newPage();
  await p.goto('https://www.youtube.com/watch?v=ySOBZmRlJ_w&list=ignore&si=ignored');
  const bar=p.locator('local-media-video');await bar.waitFor({timeout:4500});
  assert.equal(await p.locator('#actions local-media-video').count(),1);
  const box=await bar.boundingBox();
  assert(box.width>140);
  const opened=context.waitForEvent('page',{timeout:5000});
  await p.mouse.click(box.x+36,box.y+box.height/2);
  const app=await opened;
  assert(app,'local preview did not open');
  const title=app.locator('#video-title');
  await title.waitFor({timeout:4000});
  assert.equal(await app.locator('#links').inputValue(),'https://www.youtube.com/watch?v=ySOBZmRlJ_w');
  await app.waitForFunction(()=>!document.querySelector('#video-title').textContent.startsWith('Загружаю'),null,{timeout:9000});
  await app.locator('#cover').waitFor({state:'visible',timeout:4000});
  assert.equal(await title.innerText(),'Preview fixture');
  assert.deepEqual(writes,[]);
  if(process.env.TEST_PREVIEW){fs.mkdirSync('outputs',{recursive:true});await app.locator('#new').screenshot({path:'outputs/preview-check.png'});}
  for(const width of [1366,390,320]) {
    await app.setViewportSize({width,height:870});
    assert(await app.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width);
  }
  await app.locator('#direct').click();
  await app.waitForTimeout(150);
  assert.deepEqual(writes,[]);assert.equal(await app.evaluate(()=>document.activeElement.id),'job-login');
  await app.locator('#links').fill('https://example.org/sample.mp4');
  assert(await app.locator('#preview').isHidden());
  await app.locator('#quality').selectOption('mp4-720');await app.locator('#direct').click();
  await app.waitForFunction(()=>document.querySelector('#message').textContent.includes('очередь — 1'));
  assert.deepEqual(writes,[{quality:'mp4-720',items:[{url:'https://example.org/sample.mp4',title:'https://example.org/sample.mp4'}]}]);
  await p.evaluate(()=>{history.pushState({},'','/');document.dispatchEvent(new Event('yt-navigate-finish'));});
  await bar.waitFor({state:'detached',timeout:2000});
  await p.evaluate(()=>{history.pushState({},'','/shorts/ySOBZmRlJ_w');document.dispatchEvent(new Event('yt-navigate-finish'));});
  await bar.waitFor({timeout:2000});
  assert(await bar.evaluate(x=>x.hasAttribute('floating')));
  const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
  assert.ok(manifest.action?.default_popup,'The toolbar must offer an action for other sites');
  const exts=await context.newPage();
  await exts.goto('chrome://extensions/');
  const extension=exts.locator('extensions-item').filter({hasText:'Медиа Локально'}).first();
  await extension.waitFor({timeout:3000});
  const origin='chrome-extension://'+await extension.getAttribute('id');
  // Playwright opens the extension page directly. Emulate only the tab supplied
  // by the user's toolbar gesture, which headless Chromium does not dispatch.
  const sites=[
    ['YouTube','https://www.youtube.com/watch?v=ySOBZmRlJ_w'],
    ['VK Видео','https://vkvideo.ru/video-10_123'],
    ['Instagram','https://www.instagram.com/reel/Ab12x/'],
    ['TikTok','https://www.tiktok.com/@example/video/7719159307417193761'],
    ['RUTUBE','https://rutube.ru/video/0123456789abcdef0123456789abcdef/'],
    ['ОК','https://ok.ru/video/123'],
    ['Vimeo','https://vimeo.com/456'],
    ['Dailymotion','https://www.dailymotion.com/video/x123']
  ];
  for(const [site,expected] of [...sites,[null,'https://example.org/']]){
    const popup=await context.newPage();
    const source=expected+(expected.includes('?')?'&':'?')+'tracking=remove#fragment';
    await popup.addInitScript(url=>{chrome.tabs.query=async()=>[{url}];},source);
    await popup.goto(origin+'/'+manifest.action.default_popup);
    await popup.waitForFunction(()=>document.querySelector('#notice').textContent.length>0,null,{timeout:3000});
    const transfer=popup.locator('#transfer');
    if(site){
      assert.equal(await popup.locator('#site').innerText(),site);
      assert(await transfer.isEnabled(),site);
      await popup.locator('select').selectOption('mp4-720');
      const tab=context.waitForEvent('page',{timeout:4000});
      await transfer.click();
      const local=await tab;
      await local.locator('#preview').waitFor({timeout:3000});
      assert.equal(await local.locator('#links').inputValue(),expected,site);
      assert.equal(await local.locator('#quality').inputValue(),'mp4-720',site);
      await local.close();
    }else assert(await transfer.isDisabled());
    assert.equal(writes.length,1,'opening the popup must not add to the queue');
    await popup.close();
  }
  console.log('PASS: installed toolbar popup with simulated activeTab, all eight sites, tracking removed, unsupported page');
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  console.log('PASS: MV3 on a simulated watch page, button, canonical link, manual confirmation, viewport sizes, Shorts, SPA transitions');
} finally {await context.close();}

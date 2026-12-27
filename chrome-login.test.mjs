import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chromeForYouTube,authFailure,jobView} from './youtube-check.mjs';

const url='https://youtu.be/ySOBZmRlJ_w?list=irrelevant';
const job={url,status:'error',error:'YT_SIGN_IN'};
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'media-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const data=path.join(dir,'YouTube-Chrome');
  const profile=path.join(data,'Default');
  const chrome=chromeForYouTube(data);
  return {data,profile,chrome};
}
test('A new Chrome window is restricted to the application directory and YouTube',t=>{
  const {chrome,data,profile}=fixture(t);
  assert.throws(()=>chrome.download(job),/Войдите/);
  assert.equal(fs.existsSync(data),false);
  const args=chrome.launchOptions(job);
  assert(args.includes('--user-data-dir='+data));
  assert(args.includes('--profile-directory=Default'));
  assert.equal(args.at(-1),'https://www.youtube.com/');
  assert.throws(()=>chrome.download(job),/Войдите/);
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile,'Preferences'),'{}');
  assert.deepEqual(chrome.download(job),['--cookies-from-browser','chrome:'+profile]);
  assert.equal(jobView(job).watchUrl,'https://www.youtube.com/watch?v=ySOBZmRlJ_w');
  assert.deepEqual(chrome.launchOptions(job),args);
});
test('Chrome cannot be requested for unrelated jobs or reused directories',t=>{
  const {chrome,data}=fixture(t);
  for(const item of [{...job,status:'done'},{...job,url:'https://example.com/'},{...job,error:'unrelated'}]){
    assert.throws(()=>chrome.launchOptions(item));
    assert.throws(()=>chrome.download(item));
  }
  assert.equal(fs.existsSync(data),false);
  fs.mkdirSync(data);
  fs.mkdirSync(path.join(data,'Default'));
  assert.throws(()=>chrome.launchOptions(job));
  assert.throws(()=>chrome.download(job));
});
test('Only short actionable errors survive a Chrome download failure',()=>{
  for(const [reason,text] of [
    ['ERROR: Could not copy Chrome cookie database','Закройте'],
    ['WARNING: Failed to decrypt with DPAPI','защи'],
    ['ERROR: [youtube] Sign in to confirm you’re not a bot','подтвержд'],
    ['foo','скачать']
  ]) {
    const error=authFailure(reason+' SECRET','chrome');
    const view=jobView({...job,error});
    assert.equal(view.code,'YT_SIGN_IN');
    assert(view.error.toLowerCase().includes(text.toLowerCase()));
    assert(!JSON.stringify(view).includes('SECRET'));
  }
});

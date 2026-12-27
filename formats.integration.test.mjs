// Run with node --test formats.integration.test.mjs. No public sites or profiles.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('.',import.meta.url));
const host='127.0.0.1';
const heights=[360,480,540,720,1080,1440,2160];
const tool=(name,args,cwd)=>execFileSync(path.join(root,'bin',name+'.exe'),args,
  {cwd,windowsHide:true,encoding:'utf8',timeout:60000});

function makeMedia(dir){
  // Two one-second fragments per rendition. The audio is a synthetic test tone.
  const maps=heights.flatMap((height,i)=>['-map','0:v:0','-s:v:'+i,
    Math.round(height*8/9)*2+'x'+height,'-b:v:'+i,(i+1)*400+'k']);
  const inputs=['-nostdin','-v','error','-f','lavfi','-i','color=blue:s=3840x2160:r=4:d=2',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=44100:duration=2'];
  const codecs=['-c:v','libx264','-preset','ultrafast','-g','4','-threads:v','1',
    '-c:a','aac','-b:a','64k'];
  tool('ffmpeg',[...inputs,...maps,'-map','1:a:0',...codecs,
    '-f','dash','-seg_duration','1','-hls_playlist','1',
    '-adaptation_sets','id=0,streams=v id=1,streams=a','dash.mpd'],dir);
  tool('ffmpeg',[...inputs,...codecs,'-s:v','1280x720','direct.mp4'],dir);
  assert.match(fs.readFileSync(path.join(dir,'master.m3u8'),'utf8'),/#EXT-X-MEDIA:TYPE=AUDIO/);
  const types={'.mpd':'application/dash+xml','.m3u8':'application/vnd.apple.mpegurl',
    '.m4s':'video/iso.segment','.mp4':'video/mp4'};
  const files=new Map(fs.readdirSync(dir).map(name=>['/'+name,{
    type:types[path.extname(name)],data:fs.readFileSync(path.join(dir,name))
  }]));
  return http.createServer((req,res)=>{
    const file=files.get(req.url);
    if(!file){res.writeHead(404).end();return;}
    res.writeHead(200,{'Content-Type':file.type,'Content-Length':file.data.length});
    res.end(file.data);
  });
}

async function listen(server){
  server.listen(0,host);
  await once(server,'listening');
  return server.address().port;
}

async function startApp(t,temp){
  const folder=path.join(temp,'downloads');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(temp,'state.json'),JSON.stringify({folder,parallel:3,paused:true,jobs:[]}));
  const probe=http.createServer();
  const port=await listen(probe);
  await new Promise(resolve=>probe.close(resolve));
  const base='http://'+host+':'+port+'/api/';
  const child=spawn(process.execPath,['server.mjs'],{cwd:root,windowsHide:true,stdio:'ignore',
    env:{...process.env,PORT:String(port),MEDIA_DATA:temp,NO_PROXY:host,no_proxy:host}});
  const state=()=>fetch(base+'state').then(r=>r.json());
  let token;
  async function post(route,data){
    const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',
      'X-Local-Token':token},body:JSON.stringify(data)});
    const value=await r.json();
    assert.equal(r.status,200,value.error);
    return value;
  }
  t.after(async()=>{
    if(child.exitCode!==null)return;
    const exit=once(child,'exit');
    if(token)await post('stop',{}).catch(()=>child.kill());
    else child.kill();
    await exit;
  });
  for(let i=0;i<80;i++){
    if(child.exitCode!==null)throw Error('isolated server failed');
    const s=await state().catch(()=>null);
    if(s){
      assert.equal(s.folder,folder);
      token=s.token;
      return {folder,state,post};
    }
    await sleep(100);
  }
  throw Error('isolated server timeout');
}

function checkFile(folder,job,expected){
  assert.equal(job.status,'done',job.error);
  assert.equal(job.files.length,1);
  const file=job.files[0];
  assert.equal(path.dirname(file),folder);
  assert.equal(path.extname(file),'.'+expected.ext);
  const bytes=fs.readFileSync(file);
  assert.deepEqual(job.checksums,[{size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}]);
  const {streams,format}=JSON.parse(tool('ffprobe',['-v','error','-show_entries',
    'stream=codec_type,codec_name,height:format=duration','-of','json',file],folder));
  assert.ok(Number(format.duration)>=1.9&&Number(format.duration)<2.2,format.duration);
  const audio=streams.filter(s=>s.codec_type==='audio');
  assert.equal(audio.length,1);
  assert.equal(audio[0].codec_name,expected.ext==='mp3'?'mp3':'aac');
  const video=streams.filter(s=>s.codec_type==='video');
  assert.deepEqual(video.map(s=>s.height),expected.height?[expected.height]:[]);
  if(video.length)assert.equal(video[0].codec_name,'h264');
}

test('isolated DASH & HLS downloads and selectable formats',{timeout:180000},async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'local-media-formats-'));
  const source=path.join(temp,'source');
  fs.mkdirSync(source);
  const media=makeMedia(source);
  const port=await listen(media);
  t.after(()=>{media.closeAllConnections();media.close();});
  const {folder,state,post}=await startApp(t,temp);
  t.after(()=>{
    assert.equal(path.dirname(temp),path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('local-media-formats-'));
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
  });
  const dash='http://'+host+':'+port+'/dash.mpd';
  const hls='http://'+host+':'+port+'/master.m3u8';
  const direct='http://'+host+':'+port+'/direct.mp4';
  for(const url of [dash,hls])await t.test('read all renditions from '+path.basename(url),async()=>{
    const data=await post('analyze',{url});
    assert.equal(data.items.length,1);
    assert.deepEqual(data.items[0].heights,[...heights].reverse());
  });
  const cases=[
    {url:dash,quality:'best',ext:'mkv',height:2160},
    ...[480,720,1080].map(height=>({url:dash,quality:String(height),ext:'mkv',height})),
    ...heights.map(height=>({url:dash,quality:'mp4-'+height,ext:'mp4',height})),
    {url:dash,quality:'mp4-600',ext:'mp4',height:540},
    {url:dash,quality:'mp3',ext:'mp3'},
    {url:hls,quality:'mp4-720',ext:'mp4',height:720},
    {url:hls,quality:'best',ext:'mkv',height:2160},
    {url:hls,quality:'mp3',ext:'mp3'},
    {url:direct,quality:'best',ext:'mp4',height:720},
    // A single progressive source has no lower variant. Remux is not rescaling.
    {url:direct,quality:'mp4-360',ext:'mp4',height:720}
  ];
  const items=cases.map(({url,quality})=>({url,quality}));
  assert.equal((await post('add',{items,quality:'best'})).added,items.length);
  await post('settings',{paused:false});
  const until=Date.now()+125000;
  let jobs;
  do{
    await sleep(250);
    ({jobs}=await state());
  }while(jobs.some(j=>['running','queued'].includes(j.status))&&Date.now()<until);
  for(const [i,c] of cases.entries()){
    await t.test(path.basename(c.url)+' '+c.quality+' -> '+(c.height||'audio')+' '+c.ext,()=>{
      checkFile(folder,jobs[i],c);
    });
  }
});

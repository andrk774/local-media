import test from 'node:test';
import assert from 'node:assert/strict';
import {previewInfo} from './youtube-check.mjs';
import {watchLink,fromHelper,splitLinks,originalVideo} from './public/youtube.js';
import {options} from './download-options.mjs';
const id='ySOBZmRlJ_w';
const watch='https://www.youtube.com/watch?v='+id;
test('Separate links at a new line or whitespace before a new URL',()=>{
  const other='https://youtu.be/abcdefghijk?t=45';
  for(const gap of [' '.repeat(72),' ','\t','\r\n',' \n\n ','\u00a0','\u2028']){
    assert.deepEqual(splitLinks('  '+watch+gap+other+'  '),[watch,other]);
  }
  assert.deepEqual(splitLinks(' \r\n\t '),[]);
  assert.deepEqual(splitLinks(watch+'  file:///disk'),[watch,'file:///disk']);
  for(const url of ['https://example.com/a b.mp4','https://example.com/a%20b?u=https://example.org/video',
    'https://example.com/?q=one%20https://example.com/b',watch+'&list=PL123&index=2']){
    assert.deepEqual(splitLinks(url),[url]);
  }
});
test('Recognize old combined YouTube jobs only if their full original input matches',()=>{
  const title=watch+' '.repeat(72)+'https://www.youtube.com/watch?v=abcdefghijk';
  const url=new URL(title).href;
  assert.equal(originalVideo({title,url}),watch);
  assert.equal(originalVideo({title,url:watch}),null);
  assert.equal(originalVideo({title:'A normal title',url}),null);
  assert.equal(originalVideo({title:title.slice(0,-1),url}),null);
  const page='https://example.com/a https://example.com/b';
  assert.equal(originalVideo({title:page,url:new URL(page).href}),null);
});
test('Only an eleven-character YouTube video ID and known format can be imported',()=>{
  assert.deepEqual(fromHelper('#youtube='+id+'&quality=mp4-720'),{url:watch,quality:'mp4-720'});
  for(const hash of ['#queue','#youtube=abc','#youtube='+id+'%2Fmore','#youtube=https://example.org/','#youtube='+id+'&quality=--help','#youtube='+id+'&auto=1']) assert.equal(fromHelper(hash),null);
  assert.equal(watchLink('https://www.youtube.com/shorts/'+id+'?feature=share'),watch);
});
test('Preview ignores tracking, html and third-party thumbnails without following redirects',async()=>{
  const request=async(url,opts)=>{
    assert.equal(new URL(url).origin,'https://www.youtube.com');
    assert.equal(new URL(url).searchParams.get('url'),watch);
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers,undefined);
    return Response.json({title:'Курс',author_name:'Автор',html:'ignored',thumbnail_url:'https://example.org/tracker'});
  };
  assert.deepEqual(await previewInfo('https://youtu.be/'+id+'?si=x',request),{id,title:'Курс',author:'Автор'});
  let calls=0;
  await assert.rejects(previewInfo('https://example.org/'+id,async()=>++calls));
  assert.equal(calls,0);
  assert.deepEqual(await previewInfo(watch,async()=>new Response(null,{status:403})),{id,title:'',author:''});
});
test('MP4 presets use a bounded format and remux; older options still work',()=>{
  for(const q of ['360','480','720','1080','1440','2160']){
    const args=options('mp4-'+q);
    assert(args[1].includes('height<=?'+q));
    assert.equal(args.at(-1),'mp4');
    assert(args.includes('--remux-video'));
  }
  assert.throws(()=>options('mp4-123'));
  assert.equal(options('best').at(-1),'mkv');
});

test('Import only individual videos from the seven additional sites, stripping tracking',()=>{
  const examples=[
    ['https://vkvideo.ru/video-156842705_456239180?list=secret','https://vkvideo.ru/video-156842705_456239180'],
    ['https://vk.com/clip-222_33?ref=feed','https://vk.com/clip-222_33'],
    ['https://www.instagram.com/reel/A_B-c/?igsh=x','https://www.instagram.com/reel/A_B-c/'],
    ['https://www.tiktok.com/@example/video/7719159307417193761?_t=x','https://www.tiktok.com/@example/video/7719159307417193761'],
    ['https://rutube.ru/video/8a8a22bf1e01de71d7026df6e921cedc/?ysclid=test','https://rutube.ru/video/8a8a22bf1e01de71d7026df6e921cedc/'],
    ['https://ok.ru/video/331?foo=bar','https://ok.ru/video/331'],
    ['https://vimeo.com/9876#t=2','https://vimeo.com/9876'],
    ['https://www.dailymotion.com/video/x2aBC?t=1','https://www.dailymotion.com/video/x2aBC']
  ];
  for(const [url,expected] of examples){
    const ref=fromHelper('#'+new URLSearchParams({video:url,quality:'mp4-1080'}));
    assert.deepEqual(ref,{url:expected,quality:'mp4-1080'},url);
  }
  for(const video of ['https://vk.com/', 'https://www.instagram.com/accounts/login/', 'https://tiktok.com.evil.com/@x/video/123',
    'https://me:secret@ok.ru/video/331','http://127.0.0.1:8765/api/add','https://vimeo.com/123/private','https://vk.com:82/video1_2','file:///C:/temp']){
    assert.equal(fromHelper('#'+new URLSearchParams({video})),null);
  }
  for(const extra of ['&youtube='+id,'&video=other','&auto=1','&quality=best&quality=best','&quality=--exec'])
    assert.equal(fromHelper('#video=https://ok.ru/video/331'+extra),null);
});

test('MP4 limits also accept source heights outside the usual presets',()=>{
  assert.ok(options('mp4-540')[1].includes('[height<=?540]'));
  for(const key of ['mp4-0','mp4-0540','mp4-99999','mp4-540+ba','mp4-540\n'])assert.throws(()=>options(key));
});

import * as selection from './download-options.mjs';
test('Variant estimates count a separate audio track once, omit unknown sizes and ignore DRM and storyboards',()=>{
  assert.equal(typeof selection.mediaVariants,'function');
  const variants=selection.mediaVariants([
    {vcodec:'none',acodec:'none',height:180}, {vcodec:'none',acodec:'aac',ext:'m4a',filesize:100},
    {height:540,width:960,fps:30,vcodec:'h264',acodec:'aac',ext:'mp4',filesize:720},
    {height:720,width:1280,vcodec:'vp9',acodec:'none',ext:'webm',filesize:900},
    {height:720,width:1280,fps:60,vcodec:'h264',acodec:'none',ext:'mp4',filesize_approx:1200,url:'private'},
    {height:1080,width:1920,vcodec:'h264',acodec:'none',ext:'mp4'},
    {height:1440,has_drm:true,vcodec:'vp9',acodec:'opus',ext:'webm'}
  ]);
  assert.deepEqual(variants,[
    {height:1080,width:1920,fps:null,bytes:null},
    {height:720,width:1280,fps:60,bytes:1300},
    {height:540,width:960,fps:30,bytes:720}
  ]);
});
test('A video-only size is not presented as the total if the audio size is unknown',()=>{
  assert.equal(typeof selection.mediaVariants,'function');
  const variants=selection.mediaVariants([{ext:'m4a',vcodec:'none',acodec:'aac'},
    {ext:'mp4',vcodec:'h264',acodec:'none',height:1080,filesize:1000}]);
  assert.equal(variants[0].bytes,null);
  assert.deepEqual(selection.mediaVariants(),[]);
});

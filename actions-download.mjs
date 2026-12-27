import {spawn} from 'node:child_process';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {mkdir,readdir,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validURL,options} from './download-options.mjs';

export function publicAddress(value) {
  if (isIP(value) === 4) {
    const [a,b] = value.split('.').map(Number);
    return !(a===0 || a===10 || a===127 || a>=224 || (a===169 && b===254) || (a===172 && b>=16 && b<=31) || (a===192 && (b===168 || b===0)) || (a===100 && b>=64 && b<=127) || (a===198 && (b===18 || b===19)));
  }
  return isIP(value) === 6 && /^[23][0-9a-f]{3}:/i.test(value) && !/^2001:(?:db8|0):/i.test(value);
}
export async function inputLinks(raw, resolve = lookup) {
  if (typeof raw !== 'string' || raw.length > 12000) throw Error('Укажите от 1 до 5 ссылок, каждую с новой строки');
  const links = [...new Set(raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))];
  if (!links.length || links.length > 5) throw Error('Допустимо от 1 до 5 ссылок');
  for (const text of links) {
    const u = new URL(validURL(text));
    if (u.port || /(^|\.)(localhost|local|internal)$/i.test(u.hostname)) throw Error('Нужен публичный HTTP/HTTPS-адрес на стандартном порту');
    const host = u.hostname.replace(/^\[|\]$/g,'');
    const addresses = isIP(host) ? [{address:host}] : await resolve(host,{all:true});
    if (!addresses.length || addresses.some(a=>!publicAddress(a.address))) throw Error('Локальные и служебные адреса не поддерживаются');
  }
  return links;
}
export function argumentsFor(url,quality,folder,index,root) {
  return ['--ignore-config','--no-plugin-dirs','--no-cache-dir','--no-colors','--no-progress','--socket-timeout','20','--retries','1','--fragment-retries','1','--ffmpeg-location',path.join(root,'bin'),'--js-runtimes',`node:${process.execPath}`,...options(quality),'--no-playlist','--playlist-items','1','--max-filesize','300M','--restrict-filenames','--windows-filenames','--no-overwrites','-P',folder,'-o',String(index).padStart(2,'0')+'-%(id).80B.%(ext)s','--',url];
}
async function folderBytes(folder) { let sum=0; for(const name of await readdir(folder)) { const info=await stat(path.join(folder,name)); if(info.isFile())sum+=info.size; } return sum; }
export function execute(args, root, folder) {
  return new Promise(resolve => {
    const child = spawn(path.join(root,'bin','yt-dlp.exe'),args,{cwd:root,windowsHide:true,stdio:['ignore','ignore','ignore']});
    let reason='', finished=false;
    function stop(message) {
      if (finished || reason) return;
      reason=message;
      if(child.pid && process.platform==='win32') spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).on('error',()=>child.kill());
      else child.kill();
    }
    const timer=setTimeout(()=>stop('timeout'),5*60*1000);
    const monitor=setInterval(()=>{void folderBytes(folder).then(n=>{if(n>1500*1024*1024)stop('size_limit');}).catch(()=>stop('storage_error'));},2000);
    function done(code){if(finished)return;finished=true;clearTimeout(timer);clearInterval(monitor);resolve({ok:code===0&&!reason,reason:reason||(code===0?'':'source_or_tool_error')});}
    child.on('error',()=>done(1));child.on('close',done);
  });
}
async function main() {
  const root=path.dirname(fileURLToPath(import.meta.url)), folder=path.join(root,'actions-output'), quality=process.env.MEDIA_QUALITY||'720';
  options(quality);
  const links=await inputLinks(process.env.MEDIA_URLS);
  await mkdir(folder,{recursive:true});
  const results=[];
  for(const [index,url] of links.entries()) {
    if(await folderBytes(folder)>1500*1024*1024) { results.push({item:index+1,ok:false,reason:'size_limit'}); break; }
    const outcome=await execute(argumentsFor(url,quality,folder,index+1,root),root,folder);
    const files=(await readdir(folder)).filter(n=>n.startsWith(String(index+1).padStart(2,'0')+'-') && !/\.(part|ytdl|temp)$/.test(n));
    results.push({item:index+1,...outcome,ok:outcome.ok&&files.length>0,files});
    console.log(`Item ${index+1}: ${outcome.ok&&files.length?'downloaded':'not completed'}`);
  }
  await writeFile(path.join(folder,'result.json'),JSON.stringify({quality,results},null,2));
  if(results.some(r=>!r.ok))process.exitCode=1;
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) main().catch(()=>{console.error('Download could not start: check public URLs, selected format and tool availability. Input URLs are omitted from logs.');process.exitCode=1;});

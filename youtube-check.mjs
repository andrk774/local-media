import fs from 'node:fs';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';

import {watchLink} from './public/youtube.js';

// Only oEmbed text fields are exposed. The video ID is canonical before any network call.
export async function previewInfo(raw,request=fetch){
  const watch=watchLink(raw);
  if(!watch)throw Error('Укажите ссылку на один ролик YouTube.');
  const id=new URL(watch).searchParams.get('v');
  const endpoint=new URL('https://www.youtube.com/oembed');
  endpoint.searchParams.set('url',watch);
  endpoint.searchParams.set('format','json');
  try{
    const response=await request(endpoint,{redirect:'error',signal:AbortSignal.timeout(6000)});
    if(response.ok){
      const data=await response.json();
      const text=value=>typeof value==='string'?value.trim().slice(0,250):'';
      return {id,title:text(data.title),author:text(data.author_name)};
    }
  } catch { /* A preview is optional. Allow the original download action. */ }
  return {id,title:'',author:''};
}

const messages={
  YT_SIGN_IN:'YouTube требует подтверждения входа. Войдите в отдельном окне Chrome для «Медиа Локально», затем закройте его и повторите загрузку.',
  YT_CHROME_BUSY:'Закройте окно Chrome для «Медиа Локально» и повторите загрузку. Основные окна Chrome можно оставить открытыми.',
  YT_CHROME_PROTECTED:'Chrome или Windows защитили данные входа. Загрузчик не смог их использовать. Настройки защиты менять не нужно.',
  YT_CHROME_EMPTY:'В отдельном профиле нет доступного входа. Откройте его и войдите на YouTube.',
  YT_CHROME_FAILED:'Не удалось скачать видео через Chrome. Проверьте доступность ролика и подключение.',
  YT_FILE_FAILED:'Загрузка с файлом входа не удалась. Проверьте доступ к ролику и выбранный файл.'
};

// Never send browser diagnostics, profile paths or a cookie file name back to the UI.
export function authFailure(reason,source){
  if(source==='chrome'){
    if(/failed to decrypt|app.bound|dpapi|cannot decrypt/i.test(reason))return 'YT_CHROME_PROTECTED';
    if(/could not copy.+cookie|cookie.+(?:locked|in use)|permission denied|database is locked/i.test(reason))return 'YT_CHROME_BUSY';
    if(/could not find.+cookie|no cookies found/i.test(reason))return 'YT_CHROME_EMPTY';
  }
  if(/sign in to confirm (?:that )?you[^\r\n]{0,12} not a bot/i.test(reason))return 'YT_SIGN_IN';
  return source==='chrome'?'YT_CHROME_FAILED':'YT_FILE_FAILED';
}

function allowedJob(j){
  if(j.status!=='error'||!youtubeCheck(j.error,j.url))throw Error('Вход доступен только для ролика, у которого YouTube запросил подтверждение.');
}

// The server supplies a fixed, app-owned directory. Never accept a profile from the request.
export function chromeForYouTube(dir){
  if(!path.isAbsolute(dir)||path.basename(dir)!=='YouTube-Chrome')throw Error('Недоступна папка профиля приложения.');
  const profile=path.join(dir,'Default');
  const marker=path.join(dir,'.local-media-profile');
  const isDirectory=p=>fs.lstatSync(p,{throwIfNoEntry:false})?.isDirectory();
  const isFile=p=>fs.lstatSync(p,{throwIfNoEntry:false})?.isFile();
  function check(create){
    if(create&&!fs.existsSync(dir)){
      fs.mkdirSync(path.dirname(dir),{recursive:true});
      fs.mkdirSync(dir);
      fs.writeFileSync(marker,'local-media-youtube-v1\n',{flag:'wx'});
    }
    if(!isDirectory(dir)||!isFile(marker)||(fs.existsSync(profile)&&!isDirectory(profile))){
      throw Error('Войдите через выделенный профиль Chrome. Использовать чужую папку профиля нельзя.');
    }
  }
  return {
    launchOptions(job){
      allowedJob(job);
      check(true);
      return ['--user-data-dir='+dir,'--profile-directory=Default','--no-first-run','--no-default-browser-check','--disable-sync','--new-window','https://www.youtube.com/'];
    },
    download(job){
      allowedJob(job);
      check(false);
      if(!isDirectory(profile)||!isFile(path.join(profile,'Preferences')))throw Error('Войдите в YouTube в отдельном окне Chrome и закройте его.');
      return ['--cookies-from-browser','chrome:'+profile];
    }
  };
}

export function desktopChrome(){
  if(process.platform!=='win32'||!process.env.LOCALAPPDATA)throw Error('Вход через Chrome доступен в Windows.');
  const session=chromeForYouTube(path.join(process.env.LOCALAPPDATA,'LocalMedia','YouTube-Chrome'));
  return {
    download:session.download,
    async open(job){
      const exe=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
        .filter(Boolean).map(p=>path.join(p,'Google','Chrome','Application','chrome.exe')).find(p=>fs.existsSync(p));
      if(!exe)throw Error('Google Chrome не найден. Проверьте установку браузера.');
      const args=session.launchOptions(job);
      await new Promise((resolve,reject)=>{
        const child=spawn(exe,args,{stdio:'ignore',detached:true,windowsHide:false});
        child.once('error',()=>reject(Error('Не удалось открыть Chrome.')));
        child.once('spawn',()=>{child.unref();resolve();});
      });
    }
  };
}

export function youtubeCheck(reason,url) {
  if (!Object.hasOwn(messages,reason)&&!/sign in to confirm (?:that )?you[^\r\n]{0,12} not a bot/i.test(reason||'')) return null;
  const watchUrl=watchLink(url);
  if (!watchUrl) return null;
  return {code:'YT_SIGN_IN',watchUrl,error:messages[reason]||messages.YT_SIGN_IN};
}

export function jobView(j) {
  const info=j.status==='error'&&youtubeCheck(j.error,j.url);
  return info?{...j,...info}:j;
}

// File selection happens on the Windows desktop, never via the HTTP request.
export function authenticatedArgs(job,file) {
  if (!file) return [];
  if (jobView(job).code!=='YT_SIGN_IN'||!path.win32.isAbsolute(file)||!/^[a-z]:\\/i.test(file)
      ||path.win32.extname(file).toLowerCase()!=='.txt'||/[\r\n\0]/.test(file)) {
    throw Error('Для одного ролика YouTube выберите локальный файл .txt.');
  }
  return ['--cookies',file];
}

const picker=String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$picker=[System.Windows.Forms.OpenFileDialog]::new()
$picker.Title='Медиа Локально — отдельный файл входа YouTube для одного ролика'
$picker.Filter='YouTube (Netscape cookies) (*.txt)|*.txt'
$picker.CheckFileExists=$true
if($picker.PSObject.Properties['AddToRecent']){$picker.AddToRecent=$false}
$picker.RestoreDirectory=$true
try {
  if ($picker.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    $volume=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($picker.FileName))
    if($volume.DriveType -ne 'Fixed'){throw 'Local file required'}
    [Console]::Write($picker.FileName)
  }
} finally { $picker.Dispose() }
`;

export async function chooseLocalFile() {
  if(process.platform!=='win32') throw Error('Выбор файла доступен на ПК с Windows.');
  try {
    const {stdout}=await promisify(execFile)(
      path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-STA','-Command',picker],
      {windowsHide:true,timeout:120000,maxBuffer:65536,encoding:'utf8'});
    return stdout.trim();
  } catch {
    throw Error('Файл не выбран. Используйте локальный диск и подтвердите выбор в течение двух минут.');
  }
}

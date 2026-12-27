import {execFile} from 'node:child_process';
import {stat} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';

const run = promisify(execFile);
// Hide only the helper console. The desktop shell owns the visible Explorer window.
const openInShell = `
$ErrorActionPreference = 'Stop'
$folder = $env:LOCAL_MEDIA_DESTINATION
$shell = New-Object -ComObject Shell.Application
$shell.Open($folder)
for ($i = 0; $i -lt 30; $i++) {
    foreach ($window in $shell.Windows()) {
        try {
            if ($window.Document.Folder.Self.Path -eq $folder) {
                if (-not $window.Visible) { $window.Visible = $true }
                if ($window.Visible) { exit 0 }
            }
        } catch { continue }
    }
    Start-Sleep -Milliseconds 100
}
exit 2
`;

export async function openDownloadFolder(folder) {
  if (process.platform !== 'win32') throw Error('Для открытия папки нужен Проводник Windows.');
  if (typeof folder !== 'string' || !/^[a-z]:[\\/]/i.test(folder)) {
    throw Error('Укажите локальную папку на этом компьютере.');
  }
  const dir = path.resolve(folder);
  const info = await stat(dir).catch(() => null);
  if (!info?.isDirectory()) throw Error('Папка недоступна. Проверьте путь и нажмите «Сохранить».');
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    await run(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-Command', openInShell], {
      windowsHide: true, timeout: 8500,
      env: {...process.env, LOCAL_MEDIA_DESTINATION: dir}
    });
  } catch (error) {
    if (error.code === 2 || error.killed) throw Error('Не удалось подтвердить открытие папки. Проверьте окно Проводника.');
    throw Error('Не удалось открыть Проводник. Скопируйте путь из поля выше.');
  }
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE || path.join(process.env.APPDATA, 'npm/node_modules/playwright/package.json'));
const { chromium } = require('playwright');
const parent = path.resolve('data'); fs.mkdirSync(parent, { recursive: true });
const root = fs.mkdtempSync(path.join(parent, 'player-browser-'));
const sample = path.join(root, 'sample.mp4');
const generated = spawnSync(process.env.MEDIA_FFMPEG || path.resolve('bin/ffmpeg.exe'), ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=1:d=30', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', sample], { windowsHide: true });
assert.equal(generated.status, 0, generated.stderr?.toString());
fs.writeFileSync(path.join(root, 'state.json'), JSON.stringify({ folder: root, paused: true, jobs: [{ id: 'own', status: 'done', title: 'Own silent test clip', quality: 'best', url: 'https://example.invalid/own.mp4', folder: root, files: [sample] }] }));
const child = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, PORT: '18780', MEDIA_DATA: root }, windowsHide: true, stdio: 'ignore' });
const base = 'http://127.0.0.1:18780';
let browser;
try {
  for (let i = 0; i < 60; i++) { if (await fetch(base).then(r => r.ok).catch(() => false)) break; await sleep(100); }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 820 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.getByRole('button', { name: 'Смотреть', exact: true }).click();
  await page.waitForFunction(() => Number.isFinite(document.querySelector('.local-player video').duration));
  assert.equal(await page.locator('.local-player video').evaluate(video => video.paused), true, 'opening never autoplays');
  await page.locator('.local-player video').evaluate(video => { video.currentTime = 12; });
  await page.getByRole('button', { name: 'Закрыть плеер' }).click();
  await page.getByRole('button', { name: 'Смотреть', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.local-player video').currentTime >= 11.5);
  assert.equal(await page.locator('.local-player video').evaluate(video => video.paused), true);
  await page.locator('.local-player input[type=file]').setInputFiles({ name: 'example.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:01,000 --> 00:00:03,000\nЛокальная проверка\n') });
  await page.waitForFunction(() => document.querySelector('.local-player video').textTracks[0]?.cues?.length === 1);
  await page.getByLabel('Субтитры', { exact: true }).selectOption('-1');
  assert.equal(await page.locator('.local-player video').evaluate(video => video.textTracks[0].mode), 'disabled');
  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function () { return this.name === 'slow.srt' ? new Promise(resolve => { window.finishOldSubtitle = resolve; }) : original.call(this); };
  });
  await page.locator('.local-player input[type=file]').setInputFiles({ name: 'slow.srt', mimeType: 'text/plain', buffer: Buffer.from('slow') });
  await page.waitForFunction(() => !!window.finishOldSubtitle);
  await page.locator('.local-player input[type=file]').setInputFiles({ name: 'latest.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:01,000 --> 00:00:03,000\nLatest\n') });
  await page.waitForFunction(() => document.querySelector('.local-player track')?.label === 'latest.srt');
  await page.evaluate(() => window.finishOldSubtitle('1\n00:00:01,000 --> 00:00:03,000\nStale\n'));
  await page.waitForTimeout(150);
  assert.equal(await page.locator('.local-player track').getAttribute('label'), 'latest.srt', 'a stale subtitle read cannot replace the latest selection');
  await page.getByRole('button', { name: 'Закрыть плеер' }).click();
  assert.equal(await page.locator('.local-player video').getAttribute('src'), null);
  assert.equal(await page.locator('.local-player track').count(), 0);
  await page.getByRole('button', { name: 'Смотреть', exact: true }).click();
  await page.waitForFunction(() => Number.isFinite(document.querySelector('.local-player video').duration));
  assert.equal(await page.locator('.local-player').evaluate(node => node.scrollWidth <= node.clientWidth), true, 'mobile dialog does not overflow');
  assert.deepEqual(errors, []);
  console.log('PASS: local silent video, no autoplay, restored position, local SRT, subtitle switch, mobile layout');
} finally {
  await browser?.close();
  if (child.exitCode === null) { child.kill(); await once(child, 'exit').catch(() => {}); }
  assert.ok(root.startsWith(parent + path.sep)); fs.rmSync(root, { recursive: true, force: true });
}

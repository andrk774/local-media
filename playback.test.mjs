import test from 'node:test';
import { createPlaybackLibrary } from './playback.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

test('the playback limit counts media, keeping original history indices', async t => {
  const folder = await mkdtemp(path.resolve('playback-limit-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const sample = path.join(folder, 'sample.MP4');
  const sidecar = path.join(folder, 'info.txt');
  await writeFile(sample, 'video');
  const job = { status: 'done', folder, files: [...Array(100).fill(sidecar), sample] };
  const library = createPlaybackLibrary(() => job);
  const first = await library.describe('saved');
  assert.equal(first.files.length, 1);
  assert.match(first.files[0].key, /^saved:100:/);
  assert.equal(first.truncated, false);

  job.files.push(...Array(99).fill(sample), sidecar);
  const exact = await library.describe('saved');
  assert.equal(exact.files.length, 100);
  assert.equal(exact.truncated, false);
  job.files.push(sample);
  const capped = await library.describe('saved');
  assert.equal(capped.files.length, 100);
  assert.equal(capped.truncated, true);
});

test('local player serves only completed library files, supports byte ranges, and requires a capability', async () => {
  const parent = path.resolve('data'); await mkdir(parent, { recursive: true });
  const root = await mkdtemp(path.join(parent, 'playback-test-'));
  const folder = path.join(root, 'library'); await mkdir(folder);
  const sample = path.join(folder, 'sample.mp4'), outside = path.join(root, 'outside.mp4');
  await writeFile(sample, Buffer.from('0123456789abcdef')); await writeFile(outside, 'private');
  await writeFile(path.join(root, 'state.json'), JSON.stringify({ paused: true, folder, jobs: [
    { id: 'saved', status: 'done', folder, files: [sample], quality: 'best', title: 'Sample', url: 'https://example.invalid/own.mp4' },
    { id: 'outside', status: 'done', folder, files: [outside], quality: 'best', title: 'Outside', url: 'https://example.invalid/outside.mp4' },
    { id: 'unfinished', status: 'error', folder, files: [sample], quality: 'best', title: 'Incomplete', url: 'https://example.invalid/unfinished.mp4' },
  ] }));
  const child = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, PORT: '18779', MEDIA_DATA: root }, windowsHide: true, stdio: 'ignore' });
  const base = 'http://127.0.0.1:18779';
  let token;
  try {
    for (let i = 0; i < 60; i++) {
      const state = await fetch(base + '/api/state').then(r => r.json()).catch(() => null);
      if (state?.folder === folder) { token = state.token; break; }
      await sleep(100);
    }
    assert.ok(token, 'isolated server started');
    const describe = (id, auth = token) => fetch(base + '/api/playback', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Token': auth }, body: JSON.stringify({ id }) });
    assert.equal((await describe('saved', 'bad')).status, 403);
    const response = await describe('saved'); assert.equal(response.status, 200);
    const { files } = await response.json(); assert.equal(files.length, 1); assert.equal(files[0].name, 'sample.mp4');
    const part = await fetch(base + files[0].url, { headers: { Range: 'bytes=3-7' } });
    assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), 'bytes 3-7/16'); assert.equal(await part.text(), '34567');
    assert.equal((await fetch(base + files[0].url, { headers: { Range: 'bytes=99-' } })).status, 416);
    assert.equal((await fetch(base + '/local-media/unknown')).status, 404);
    assert.equal((await describe('outside')).status, 400);
    assert.equal((await describe('unfinished')).status, 400);
    assert.equal((await fetch(base + files[0].url, { headers: { Origin: 'https://evil.invalid' } })).status, 403);
    await writeFile(sample, 'changed');
    assert.equal((await fetch(base + files[0].url)).status, 409, 'replaced media invalidates the old capability');
  } finally {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit').catch(() => {}); }
    assert.ok(root.startsWith(parent + path.sep)); await rm(root, { recursive: true, force: true });
  }
});

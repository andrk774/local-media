import test from 'node:test';
import assert from 'node:assert/strict';
import { playbackHistory } from './public/playback-state.js';

test('corrupted old history entries do not prevent saving a new position', () => {
  let value = JSON.stringify({ bad: null, malformed: { position: 'invalid' } });
  const history = playbackHistory({ getItem: () => value, setItem: (_, next) => { value = next; } });
  history.save('new', 12, 30);
  assert.equal(history.read('new').position, 12);
  assert.deepEqual(Object.keys(JSON.parse(value)), ['new']);
});

test('resume position is bounded and a completed video restarts at zero', async () => {
  const state = await import('./public/playback-state.js').catch(() => ({}));
  assert.equal(state.resumePosition?.({ position: 41, duration: 100 }, 100), 41);
  assert.equal(state.resumePosition({ position: 99, duration: 100 }, 100), 0);
  assert.equal(state.resumePosition({ position: -9 }, 100), 0);
  assert.equal(state.resumePosition({ position: 40 }, NaN), 0);
});

test('local SRT becomes VTT without altering subtitle wording', async () => {
  const state = await import('./public/playback-state.js').catch(() => ({}));
  assert.equal(state.toVtt?.('1\r\n00:00:01,000 --> 00:00:03,500\r\nПример\r\n'), 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.500\nПример\n');
  assert.throws(() => state.toVtt('not subtitles'), /субтитр/);
});

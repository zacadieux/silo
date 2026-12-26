// Pacing, pauses and daily limits for online services.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SILO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-polite-'));
const p = await import('../src/polite.js');
const { getSetting } = await import('../src/db.js');
const real = globalThis.fetch;
after(() => { globalThis.fetch = real; });
let sent = [];
let answer = () => new Response('{}');
globalThis.fetch = async (u) => { sent.push({ at: Date.now(), url: String(u) }); return answer(); };
const maze = (n = '') => `https://api.tvmaze.com/x${n}`;

test('requests to one service are spread out, also when asked for all at once', async () => {
  await Promise.all([1, 2, 3].map((n) => p.polite(maze(n))));
  assert.ok(sent[1].at - sent[0].at >= 990 && sent[2].at - sent[1].at >= 990, 'a second apart');
});

test('a short pause is sat out by everyone; the service sets its length', async () => {
  p.tuning.gaps = false;
  p.tuning.ladder = [10, 3600_000];
  sent = [];
  let first = true;
  answer = () => { if (first) { first = false; return new Response('', { status: 429, headers: { 'retry-after': '1' } }); } return new Response('{}'); };
  const t = Date.now();
  await p.polite(maze());
  assert.ok(Date.now() - t >= 990);
  assert.equal(sent.length, 2);
  assert.equal(p.restingUntil('TVmaze'), 0);
});

test('a long pause stops all requests and survives a restart', async () => {
  sent = [];
  answer = () => new Response('', { status: 429, headers: { 'retry-after': '1800' } });
  await assert.rejects(p.polite(maze()), (e) => e.code === 'RESTING' && e.until - Date.now() > 1_790_000);
  await assert.rejects(p.polite(maze()), { code: 'RESTING' });
  await assert.rejects(p.politeJson(maze()), { code: 'RESTING' });
  assert.equal(sent.length, 1);
  assert.ok(JSON.parse(getSetting('source_rests')).TVmaze.until > Date.now());
  answer = () => new Response('{}');
  await p.polite('https://en.wikipedia.org/w/api.php'); // others go on
  assert.equal(sent.length, 2);
  p.wake('TVmaze');
});

test('pauses get longer when it happens again in a row', () => {
  const ladder = [0, 5000, 9000];
  p.rest('X', 0, ladder);
  p.rest('X', 0, ladder);
  assert.ok(p.restingUntil('X') - Date.now() > 4000);
  p.rest('X', 0, ladder); // an answer to a request that was already on its way
  assert.ok(p.restingUntil('X') - Date.now() <= 5000);
});

test('a missing picture is not a refusal, an API saying 403 is', async () => {
  answer = () => new Response('', { status: 403 });
  assert.equal((await p.polite('https://image.tmdb.org/t/p/w500/x.jpg')).status, 403);
  assert.equal(p.restingUntil('TMDB'), 0);
  p.tuning.ladder = [3600_000];
  await assert.rejects(p.polite('https://en.wikipedia.org/w/api.php'), { code: 'RESTING' });
});

test('the daily limit holds until tomorrow', async () => {
  answer = () => new Response('{}');
  p.tuning.days = { 'api.themoviedb.org': 2 };
  sent = [];
  await p.polite('https://api.themoviedb.org/3/a');
  await p.polite('https://api.themoviedb.org/3/b');
  await assert.rejects(p.polite('https://api.themoviedb.org/3/c'), /enough requests to TMDB for one day/);
  assert.equal(sent.length, 2);
  assert.ok(p.restingUntil('TMDB') > Date.now());
});

test('the same question twice is asked once', async () => {
  p.wake('TMDB');
  p.tuning.days = {};
  sent = [];
  answer = () => new Response('{"a":1}');
  assert.deepEqual([await p.politeJson('https://api.themoviedb.org/3/q'), await p.politeJson('https://api.themoviedb.org/3/q')], [{ a: 1 }, { a: 1 }]);
  assert.equal(sent.length, 1);
});

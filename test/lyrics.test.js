import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLyrics } from '../src/lyrics.js';

test('synced LRC with metadata, offset and repeated stamps', () => {
  const r = parseLyrics('﻿[ti:Song]\n[offset:+500]\n[00:10.00][00:30.00]Chorus\n[00:05.5]Verse <00:06.00>word\n');
  assert.equal(r.synced, true);
  assert.deepEqual(r.lines, [{ t: 5, text: 'Verse word' }, { t: 9.5, text: 'Chorus' }, { t: 29.5, text: 'Chorus' }]);
});

test('plain lyrics keep blank lines between verses', () => {
  const r = parseLyrics('\nLine one\nLine two\n\nLine three\n\n');
  assert.equal(r.synced, false);
  assert.deepEqual(r.lines.map((l) => l.text), ['Line one', 'Line two', '', 'Line three']);
});

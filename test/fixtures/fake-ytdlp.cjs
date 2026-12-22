#!/usr/bin/env node
// Stands in for yt-dlp in tests. Reads a channel and its uploads (newest first) from $FAKE_YT_STATE.
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(process.env.FAKE_YT_STATE, 'utf8'));
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
fs.appendFileSync(process.env.FAKE_YT_STATE + '.log', args.join(' ') + '\n');

if (args.includes('-J')) {
  const n = Number(opt('--playlist-end')) || state.uploads.length;
  process.stdout.write(JSON.stringify({
    id: state.channelId, channel: state.channel, channel_id: state.channelId, title: `${state.channel} - Videos`,
    description: 'A channel about tests.', thumbnails: [],
    entries: state.uploads.slice(0, n).map((u) => ({ id: u.id, title: u.title, live_status: u.live || null })),
  }));
  process.exit(0);
}

const id = args[args.length - 1].split('v=')[1];
const up = state.uploads.find((u) => u.id === id);
if (!up || up.fail) { process.stderr.write(`ERROR: [youtube] ${id}: Video unavailable\n`); process.exit(1); }
const out = opt('-o');
const file = (ext) => out.replace('%(ext)s', ext);
process.stdout.write('[download]  42.0% of 10.00MiB\n');
if (process.env.FAKE_YT_SAMPLE) fs.copyFileSync(process.env.FAKE_YT_SAMPLE, file('mp4'));
else fs.writeFileSync(file('mp4'), 'not really a video');
if (process.env.FAKE_YT_THUMB) fs.copyFileSync(process.env.FAKE_YT_THUMB, file('jpg'));
else fs.writeFileSync(file('jpg'), 'jpg');
fs.writeFileSync(file('en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n');
fs.writeFileSync(file('info.json'), JSON.stringify({ id, title: up.title, upload_date: up.date, description: `About ${up.title}` }));

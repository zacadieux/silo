#!/usr/bin/env node
// Stands in for yt-dlp in tests. Reads a channel and its uploads (newest first) from $FAKE_YT_STATE.
// state: { channel, channelId, uploads, streams?, noVideos?, found?: [channels a search finds], slow?: ms per download }
const fs = require('node:fs');

const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(process.env.FAKE_YT_STATE, 'utf8'));
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
fs.appendFileSync(process.env.FAKE_YT_STATE + '.log', args.join(' ') + '\n');
const fail = (m) => { process.stderr.write(`ERROR: ${m}\n`); process.exit(1); };
const target = args[args.length - 1];

if (args.includes('-J')) {
  if (state.down) fail(`[youtube:tab] ${state.down}`);
  const n = Number(opt('--playlist-end')) || 100;
  const out = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };
  if (target.includes('/results?')) out({ entries: (state.found || []).slice(0, n) });
  // @other, /channel/UC… of another channel: the same uploads under another name.
  const other = (state.others || []).find((o) => target.includes(o.channelId) || target.includes(`@${o.handle}/`));
  const ch = other || state;
  if (/watch\?v=|playlist\?list=/.test(target)) out({ id: 'x', channel_id: state.channelId, channel: state.channel });
  const tab = target.split('/').pop();
  if (tab === 'videos' && ch.noVideos) fail('[youtube:tab] @test: This channel does not have a videos tab');
  if (tab === 'streams' && !ch.streams) fail('[youtube:tab] @test: This channel does not have a streams tab');
  const list = tab === 'streams' ? ch.streams : ch.uploads || [];
  out({
    id: ch.channelId, channel: ch.channel, channel_id: ch.channelId, title: `${ch.channel} - Videos`, channel_follower_count: 1234567,
    description: 'A channel about tests.', thumbnails: state.thumbnails || [],
    entries: list.slice(0, n).map((u) => ({ id: u.id, title: u.title, duration: u.duration || null, timestamp: u.at || null, live_status: u.live || null, availability: u.availability || null })),
  });
}

const id = target.split('v=')[1];
const up = [state, ...(state.others || [])].flatMap((c) => [...(c.uploads || []), ...(c.streams || [])]).find((u) => u.id === id);
if (args.includes('--sponsorblock-mark') && state.sponsorDown) fail('Postprocessing: Unable to communicate with SponsorBlock API: timed out');
if (args.includes('--write-subs') && state.subsBlocked) fail("Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests");
if (!up || up.fail) fail(`[youtube] ${id}: ${typeof up?.fail === 'string' ? up.fail : 'Video unavailable'}`);
const out = opt('-o');
const file = (ext) => out.replace('%(ext)s', ext);
const finish = () => {
  process.stdout.write('[download] 100.0% of 10.00MiB\n[download]  42.0% of 1.00MiB\n');
  if (process.env.FAKE_YT_SAMPLE) fs.copyFileSync(process.env.FAKE_YT_SAMPLE, file('mp4'));
  else fs.writeFileSync(file('mp4'), 'not really a video');
  if (process.env.FAKE_YT_THUMB) fs.copyFileSync(process.env.FAKE_YT_THUMB, file('jpg'));
  else fs.writeFileSync(file('jpg'), 'jpg');
  fs.writeFileSync(file('en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n');
  fs.writeFileSync(file('info.json'), JSON.stringify({ id, title: up.title, upload_date: up.date, duration: up.duration, description: `About ${up.title}` }));
};
process.stdout.write('[download]  42.0% of 10.00MiB\n');
if (state.slow) setTimeout(finish, state.slow); else finish();

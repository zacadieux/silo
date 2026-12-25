// Generates a small library of original test videos and songs (made here with ffmpeg, so they can be
// shared freely) for a demo or app-review server: two movies, a two-episode show and a three-song album,
// with posters, .nfo details, .srt subtitles and an "Intro" chapter for Skip intro.
//
//   node scripts/demo-media.js [output folder]     (default: demo-media)
//
// Point SILO_SEED_MEDIA at the output folder to add it as libraries on start (see src/seed.js).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(ROOT, process.argv[2] || 'demo-media');
const FONT = path.join(ROOT, 'roku', 'fonts', 'Inter-Bold.ttf').replace(/\\/g, '/').replace(/:/g, '\\:');
const YEAR = 2026;

const ff = (args) => execFileSync(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: 'inherit' });
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\u2019").replace(/:/g, '\\:').replace(/%/g, '\\%');
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const done = (file) => fs.existsSync(file) && fs.statSync(file).size > 0;

function text(t, size, y, color = 'white') {
  return `drawtext=fontfile='${FONT}':text='${esc(t)}':fontsize=${size}:fontcolor=${color}:x=(w-text_w)/2:y=${y}:shadowx=2:shadowy=2`;
}

/** Poster (2:3) or backdrop / cover image from a gradient with a title on it. */
function image(file, { w, h, title, subtitle, colors }) {
  if (done(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const vf = [text(title, Math.round(w / 11), `(h-text_h)/2-${Math.round(h / 20)}`)];
  if (subtitle) vf.push(text(subtitle, Math.round(w / 15), `(h/2)+${Math.round(h / 16)}`, 'white@0.85'));
  ff(['-f', 'lavfi', '-i', `gradients=s=${w}x${h}:c0=${colors[0]}:c1=${colors[1]}:x0=0:y0=0:x1=${w}:y1=${h}:d=1`,
    '-vf', vf.join(','), '-frames:v', '1', '-q:v', '3', file]);
}

/** Chapters file in ffmetadata format: [[title, startSeconds], ...] up to `duration`. */
function chapters(file, list, duration) {
  const lines = [';FFMETADATA1'];
  list.forEach(([title, start], i) => {
    const end = i + 1 < list.length ? list[i + 1][1] : duration;
    lines.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${start * 1000}`, `END=${end * 1000}`, `title=${title}`);
  });
  write(file, lines.join('\n') + '\n');
}

function srt(file, cues) {
  const t = (s) => { const d = new Date(s * 1000).toISOString(); return `${d.slice(11, 19)},${d.slice(20, 23)}`; };
  write(file, cues.map(([a, b, line], i) => `${i + 1}\n${t(a)} --> ${t(b)}\n${line}\n`).join('\n'));
}

/**
 * One H.264/AAC MP4 that any Roku, browser or phone plays directly.
 * source: a lavfi video source; label: text drawn at the top; duration in seconds.
 */
function video(file, { source, label, duration, chapterList, tone }) {
  if (done(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const meta = file + '.chapters.txt';
  chapters(meta, chapterList, duration);
  const vf = [
    'format=yuv420p',
    text(label, 44, 40),
    `drawtext=fontfile='${FONT}':text='%{pts\\:hms}':fontsize=36:fontcolor=white:x=(w-text_w)/2:y=h-90:box=1:boxcolor=black@0.5:boxborderw=12`,
  ].join(',');
  ff(['-f', 'lavfi', '-i', source,
    '-f', 'lavfi', '-i', `aevalsrc='${tone}':s=48000:d=${duration}`,
    '-i', meta, '-map', '0:v', '-map', '1:a', '-map_metadata', '2', '-map_chapters', '2',
    '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'animation', '-crf', '30', '-maxrate', '1200k', '-bufsize', '2400k', '-g', '48',
    '-profile:v', 'high', '-level', '4.0', '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
    '-metadata:s:a:0', 'language=eng', '-t', String(duration), '-movflags', '+faststart', file]);
  fs.rmSync(meta, { force: true });
}

function song(file, { title, track, tone, duration, artist, album }) {
  if (done(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  ff(['-f', 'lavfi', '-i', `aevalsrc='${tone}':s=44100:d=${duration}`, '-af', `afade=t=in:d=2,afade=t=out:st=${duration - 3}:d=3`,
    '-c:a', 'libmp3lame', '-b:a', '160k', '-id3v2_version', '3',
    '-metadata', `title=${title}`, '-metadata', `artist=${artist}`, '-metadata', `album_artist=${artist}`,
    '-metadata', `album=${album}`, '-metadata', `track=${track}/3`, '-metadata', `date=${YEAR}`, '-metadata', 'genre=Ambient', file]);
}

// A soft chord that swells slowly; base frequency in Hz.
const chord = (f) => `0.10*sin(2*PI*${f}*t)*(0.6+0.4*sin(2*PI*0.1*t))+0.07*sin(2*PI*${(f * 1.26).toFixed(2)}*t)+0.06*sin(2*PI*${(f * 1.5).toFixed(2)}*t)*(0.6+0.4*cos(2*PI*0.07*t))`;

console.log(`Making demo media in ${OUT} with ${config.ffmpeg}`);

// --- Movies
{
  const name = `Signal Test Pattern (${YEAR})`;
  const dir = path.join(OUT, 'movies', name);
  const duration = 16 * 60 + 30; // over 15 minutes, for resume and seek tests
  const parts = [['Intro', 0], ['Part 1: Color bars', 45], ['Part 2: Motion', 300], ['Part 3: Tones', 600], ['Credits', 960]];
  video(path.join(dir, `${name}.mp4`), { source: 'testsrc2=s=1280x720:r=24', label: 'Silo test video', duration, chapterList: parts, tone: chord(220) });
  const cues = [];
  for (let s = 5; s < duration - 10; s += 20) cues.push([s, s + 6, `Subtitle test at ${Math.floor(s / 60)} min ${s % 60} s`]);
  srt(path.join(dir, `${name}.en.srt`), cues);
  image(path.join(dir, 'poster.jpg'), { w: 600, h: 900, title: 'Signal Test', subtitle: 'Pattern', colors: ['0x1d3557', '0xe63946'] });
  image(path.join(dir, 'fanart.jpg'), { w: 1280, h: 720, title: 'Signal Test Pattern', colors: ['0x1d3557', '0x457b9d'] });
  write(path.join(dir, 'movie.nfo'), `<?xml version="1.0" encoding="UTF-8"?>\n<movie>\n  <title>Signal Test Pattern</title>\n  <year>${YEAR}</year>\n  <plot>${xml('A 16-minute test film for checking playback: color bars, moving patterns, a running clock, English subtitles and chapters, including an Intro you can skip.')}</plot>\n  <genre>Documentary</genre>\n  <genre>Experimental</genre>\n  <mpaa>G</mpaa>\n</movie>\n`);
}
{
  const name = `Mandelbrot Drift (${YEAR})`;
  const dir = path.join(OUT, 'movies', name);
  const duration = 180;
  video(path.join(dir, `${name}.mp4`), { source: 'mandelbrot=s=1280x720:r=24:maxiter=256', label: 'Mandelbrot Drift', duration, chapterList: [['Opening', 0], ['Deep zoom', 60]], tone: chord(174.6) });
  image(path.join(dir, 'poster.jpg'), { w: 600, h: 900, title: 'Mandelbrot', subtitle: 'Drift', colors: ['0x0b132b', '0x5bc0be'] });
  image(path.join(dir, 'fanart.jpg'), { w: 1280, h: 720, title: 'Mandelbrot Drift', colors: ['0x0b132b', '0x3a506b'] });
  write(path.join(dir, 'movie.nfo'), `<?xml version="1.0" encoding="UTF-8"?>\n<movie>\n  <title>Mandelbrot Drift</title>\n  <year>${YEAR}</year>\n  <plot>${xml('Three minutes falling into the Mandelbrot set, with a slow ambient score.')}</plot>\n  <genre>Animation</genre>\n  <genre>Experimental</genre>\n  <mpaa>G</mpaa>\n</movie>\n`);
}

// --- TV show with two episodes
{
  const show = 'Pattern Lab';
  const dir = path.join(OUT, 'shows', show);
  image(path.join(dir, 'poster.jpg'), { w: 600, h: 900, title: 'Pattern Lab', subtitle: 'Season 1', colors: ['0x2d6a4f', '0xf4a261'] });
  image(path.join(dir, 'fanart.jpg'), { w: 1280, h: 720, title: 'Pattern Lab', colors: ['0x2d6a4f', '0x40916c'] });
  write(path.join(dir, 'tvshow.nfo'), `<?xml version="1.0" encoding="UTF-8"?>\n<tvshow>\n  <title>${show}</title>\n  <year>${YEAR}</year>\n  <plot>${xml('A short test series: each episode explores one moving pattern. Made for trying out Up next, Skip intro and resume.')}</plot>\n  <genre>Documentary</genre>\n  <mpaa>TV-G</mpaa>\n</tvshow>\n`);
  const eps = [
    [1, 'Color Bars', 'smptehdbars=s=1280x720:r=24', chord(196), 'Classic color bars and a test tone, the way every broadcast day used to start.'],
    [2, 'Game of Life', 'life=s=1280x720:r=24:mold=10:ratio=0.1:death_color=#C83232:life_color=#00ff00', chord(233.1), 'Conway\u2019s Game of Life grows, collides and settles.'],
  ];
  for (const [n, title, source, tone, plot] of eps) {
    const base = `${show} - S01E0${n} - ${title}`;
    const file = path.join(dir, 'Season 01', `${base}.mp4`);
    const duration = 240;
    video(file, { source, label: `${show}: ${title}`, duration, chapterList: [['Intro', 0], ['Episode', 30], ['Credits', 225]], tone });
    write(path.join(dir, 'Season 01', `${base}.nfo`), `<?xml version="1.0" encoding="UTF-8"?>\n<episodedetails>\n  <title>${xml(title)}</title>\n  <season>1</season>\n  <episode>${n}</episode>\n  <plot>${xml(plot)}</plot>\n</episodedetails>\n`);
    if (n === 1) {
      const cues = [];
      for (let s = 32; s < duration - 20; s += 15) cues.push([s, s + 5, `Pattern Lab subtitle at ${s} seconds`]);
      srt(path.join(dir, 'Season 01', `${base}.en.srt`), cues);
    }
  }
}

// --- Music: one album, three songs
{
  const artist = 'Silo Test Band';
  const album = 'Test Tones';
  const dir = path.join(OUT, 'music', artist, `${album} (${YEAR})`);
  image(path.join(dir, 'cover.jpg'), { w: 600, h: 600, title: 'Test Tones', subtitle: artist, colors: ['0x6a4c93', '0x1982c4'] });
  [['Low Hum', 130.8], ['Middle Light', 164.8], ['High Window', 261.6]].forEach(([title, f], i) =>
    song(path.join(dir, `0${i + 1} - ${title}.mp3`), { title, track: i + 1, tone: chord(f), duration: 75, artist, album }));
}

console.log('Demo media ready.');

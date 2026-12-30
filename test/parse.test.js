import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMovie, parseEpisode, parseTrackFile, cleanTitle, sortTitle, parseIndex } from '../src/parse.js';

test('movie names', () => {
  assert.deepEqual(parseMovie('/m/The Matrix (1999)/The Matrix (1999).mkv'), { title: 'The Matrix', year: 1999 });
  assert.deepEqual(parseMovie('/m/Blade.Runner.2049.2017.2160p.UHD.BluRay.x265.mkv'), { title: 'Blade Runner 2049', year: 2017 });
  assert.deepEqual(parseMovie('/m/Heat [1995] 1080p.mp4'), { title: 'Heat', year: 1995 });
  assert.deepEqual(parseMovie('/m/Arrival (2016)/movie.mkv'), { title: 'Arrival', year: 2016 });
  assert.equal(parseMovie('/m/Some Film.mkv').title, 'Some Film');
  assert.equal(parseMovie('/m/Some Film.mkv').year, null);
});

test('episode names', () => {
  assert.deepEqual(parseEpisode('/tv/Show/Season 1/Show.Name.S01E02.Pilot.Part.2.720p.WEB-DL.mkv'),
    { series: 'Show Name', season: 1, episode: 2, episodeEnd: null, title: 'Pilot Part 2' });
  const multi = parseEpisode('/tv/Show/Show - s02e05-e06 - Finale.mkv');
  assert.equal(multi.season, 2); assert.equal(multi.episode, 5); assert.equal(multi.episodeEnd, 6); assert.equal(multi.title, 'Finale');
  const x = parseEpisode('/tv/Show/Show 3x07.mp4');
  assert.equal(x.season, 3); assert.equal(x.episode, 7);
  const folder = parseEpisode('/tv/Show/Season 4/05 - The One.mkv');
  assert.equal(folder.season, 4); assert.equal(folder.episode, 5); assert.equal(folder.title, 'The One');
  const specials = parseEpisode('/tv/Show/Specials/Episode 2.mkv');
  assert.equal(specials.season, 0); assert.equal(specials.episode, 2);
  assert.equal(parseEpisode('/tv/Show/random video.mkv'), null);
});

test('track names and helpers', () => {
  assert.deepEqual(parseTrackFile('/m/A/B/03 - Song Name.flac'), { disc: null, track: 3, artist: null, title: 'Song Name' });
  assert.deepEqual(parseTrackFile('/m/A/B/1-04 Artist - Title.mp3'), { disc: 1, track: 4, artist: 'Artist', title: 'Title' });
  assert.equal(parseIndex('3/12'), 3);
  assert.equal(parseIndex(''), null);
  assert.equal(sortTitle('The Office'), 'office');
  assert.equal(cleanTitle('Movie.Name.1080p.BluRay'), 'Movie Name');
});

test('the season folder decides, in all the ways people name it', () => {
  const at = (p) => { const e = parseEpisode(`/tv/The Simpsons/${p}`, '/tv'); return e && `${e.season}x${e.episode ?? '-'}`; };
  for (const dir of ['Season 5', 'Season 05 (1993)', 'Season 5 [1080p]', 'The Simpsons - Season 5', 'The.Simpsons.S05.1080p.WEB', 'S5', 'Season Five', '5', '5th Season', 'Staffel 5', 'Season 5/Disc 1']) {
    for (const f of ['03 - Homer', 'The Simpsons S05E03', 'The Simpsons 5x3', 'The Simpsons 503', '503 - Homer', 'The Simpsons - 03 - Homer', 'E03 Homer', 'The Simpsons [5.03] Homer']) assert.equal(at(`${dir}/${f}.mkv`), '5x3', `${dir}/${f}`);
    assert.equal(at(`${dir}/Homer Goes to College 1080p.mkv`), '5x-', dir);
  }
  assert.equal(at('Season 5/The Simpsons S01E03.mkv'), '5x3'); // sorted by hand: the folder is right
  assert.equal(at('Season 5/The Simpsons S00E03.mkv'), '0x3');
  assert.equal(at('Specials/The Simpsons S05E03.mkv'), '5x3');
  assert.equal(at('Season 1-10/The Simpsons S04E03.mkv'), '4x3');
  assert.equal(at('S01-S10/Season 4/03 - Lisa.mkv'), '4x3');
  assert.equal(at('Homer.mkv'), null);
  assert.equal(parseEpisode('/media/TV Series 2/Show/Show - Name.mkv', '/media/TV Series 2'), null); // the library's own name isn't a season
  assert.equal(parseEpisode('/tv/24/24 S03E05.mkv', '/tv').season, 3); // nor is a show called 24
});

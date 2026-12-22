import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNfo, nfoFields } from '../src/nfo.js';

test('movie nfo', () => {
  const n = parseNfo(`<?xml version="1.0" encoding="utf-8"?>
<movie>
  <title>Amélie &amp; Friends</title>
  <plot><![CDATA[A shy waitress <b>decides</b> to change lives.]]></plot>
  <ratings><rating name="themoviedb" max="10" default="true"><value>7.9</value></rating></ratings>
  <genre>Comedy</genre><genre>Romance</genre>
  <uniqueid type="imdb">tt0211915</uniqueid><uniqueid type="tmdb" default="true">194</uniqueid>
  <premiered>2001-04-25</premiered>
  <actor><name>Audrey Tautou</name><role>Amélie</role></actor><actor><name>Mathieu Kassovitz</name></actor>
</movie>`);
  assert.equal(n.people, 'Audrey Tautou, Mathieu Kassovitz');
  assert.equal(n.title, 'Amélie & Friends');
  assert.equal(n.year, 2001);
  assert.equal(n.rating, 7.9);
  assert.equal(n.tmdbId, 194);
  assert.equal(n.genres, 'Comedy, Romance');
  assert.match(n.overview, /shy waitress/);
  assert.deepEqual(Object.keys(nfoFields(n)).sort(), ['genres', 'overview', 'people', 'rating', 'title', 'tmdb_id', 'year']);
});

test('episode nfo and non-xml nfo', () => {
  const e = parseNfo('<episodedetails><title>Pilot</title><season>1</season><episode>1</episode><aired>2010-01-02</aired><plot>It begins.</plot></episodedetails>');
  assert.equal(e.title, 'Pilot');
  assert.equal(e.episode, 1);
  assert.equal(e.year, 2010);
  assert.equal(parseNfo('https://www.themoviedb.org/movie/603'), null);
  assert.deepEqual(nfoFields(null), {});
});

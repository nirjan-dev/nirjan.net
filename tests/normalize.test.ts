import assert from 'node:assert/strict';
import test from 'node:test';
import { normalize, type Group } from '../src/popfeed/normalize.ts';
import type { RecordRow } from '../src/popfeed/pds.ts';

const createdAt = '2025-02-14T12:30:00.000Z';
function row(collection: string, key: string, data: Record<string, unknown>): RecordRow {
  const $type = `social.popfeed.${collection}`;
  return { uri: `at://did:plc:example/${$type}/${key}`, cid: key, value: { $type, ...data } };
}
function log(key: string, data: Record<string, unknown>) {
  return row('feed.log', key, { createdAt, experiencedOn: '2025-01-12', ...data });
}
function read(groups: Map<string, Group>, path: `media/${string}`): Group['work'];
function read(groups: Map<string, Group>, path: `log/${string}`): Group['logs'][string];
function read(groups: Map<string, Group>, path: string) {
  const [type, key] = path.split('/');
  const data = type === 'media' ? groups.get(key)?.work : [...groups.values()].find(group => group.logs[key])?.logs[key];
  assert.ok(data, `Missing ${path}`);
  return data;
}
function image(letter: string) {
  return { $type: 'blob', ref: { $link: `b${letter.repeat(58)}` }, mimeType: 'image/jpeg' };
}

test('reviews follow AT URIs, not titles, provider IDs or matching record keys', () => {
  const show = { title: 'Mirror', creativeWorkType: 'tv_show', identifiers: { tmdbId: 101, imdbId: 'tt00101' } };
  const text = '**Not markup**\n\n<em>Second paragraph</em>\n---\nspoilers: false';
  const review = row('feed.review', 'one', { text, createdAt, containsSpoilers: true });
  const first = log('one', { ...show, rating: 0 });
  const second = log('two', { ...show, rating: 7.5, isRevisit: true, reviewUri: review.uri });
  review.value.logUri = second.uri;
  const other = log('three', { ...show, identifiers: { tmdbId: 102 }, isRevisit: true });
  const orphan = row('feed.review', 'three', { ...show, createdAt, text: 'Unlinked' });
  const like = row('media.like', 'liked', { creativeWorkType: 'tv_show', identifiers: show.identifiers });
  const records = [second, other, review, first, orphan, like];
  const files = normalize(records, false);
  assert.deepEqual(normalize(records.toReversed(), false), files);
  assert.equal(files.size, 2);
  const original = read(files, 'log/popfeed-one');
  const repeat = read(files, 'log/popfeed-two');
  const separate = read(files, 'log/popfeed-three');
  assert.equal(original.media, repeat.media);
  assert.notEqual(original.media, separate.media);
  assert.equal(original.rating, 0);
  assert.equal(original.review, undefined);
  assert.equal(separate.review, undefined);
  assert.equal(separate.revisit, true);
  assert.deepEqual(repeat, {
    media: original.media, date: '2025-01-12', createdAt, rating: 7.5, status: 'finished', revisit: true,
    source: second.uri, review: { text, spoilers: true, createdAt },
  });
  const work = read(files, `media/${original.media}`);
  assert.deepEqual(work.identifiers, { tmdbId: '101', imdbId: 'tt00101' });
  assert.equal(work.favourite, true);
  assert.equal(read(files, `media/${separate.media}`).favourite, undefined);
});

test('only season and show logs publish; episode data never supplies metadata, ratings or reviews', () => {
  const list = row('feed.list', 'series', { listType: 'currently_watching_tv_shows' });
  const show = row('feed.listItem', 'show', {
    listUri: list.uri, listType: list.value.listType, title: 'Islands', creativeWorkType: 'tv_show',
    identifiers: { tmdbId: '23' }, mainCredit: 'Station', mainCreditRole: 'Network',
    poster: image('a'), releaseDate: '2000-05-01T00:00:00.000Z',
    watchedEpisodes: [
      { seasonNumber: 2, episodeNumber: 2 }, { seasonNumber: 0, episodeNumber: 1 },
      { seasonNumber: 2, episodeNumber: 1 }, { seasonNumber: 2, episodeNumber: 2 },
    ],
  });
  const season = log('season', {
    creativeWorkType: 'tv_season', identifiers: { tmdbId: '54', seasonNumber: 2, tmdbTvSeriesId: '23' },
    title: 'Islands - Season 2', poster: image('b'), rating: 8, releaseDate: '2002-01-01',
  });
  const episode = log('episode', {
    creativeWorkType: 'tv_episode', title: 'Islands - S0E1 - Pilot', poster: image('c'),
    identifiers: { tmdbId: '51', seasonNumber: 0, episodeNumber: 1, tmdbTvSeriesId: '23' },
    mainCredit: 'Hidden', genres: ['Hidden'], rating: 10, releaseDate: '1999-01-01',
  });
  const movie = log('film', { creativeWorkType: 'movie', title: 'Islands', identifiers: { tmdbId: '23' } });
  const review = row('feed.review', 'pilot', { logUri: episode.uri, text: 'Hidden', createdAt });
  const like = row('media.like', 'pilot', { creativeWorkType: 'tv_episode', identifiers: episode.value.identifiers });
  const hidden = [episode, review, like];
  assert.equal(normalize(hidden, true).size, 0);
  const files = normalize([...hidden, show, movie, list, season], true);
  assert.deepEqual(files, normalize([show, movie, list, season], true));
  assert.equal(files.size, 2);
  assert.equal(read(files, 'log/popfeed-film').media, 'popfeed-movie-tmdb-23');
  const series = read(files, 'log/popfeed-season');
  assert.equal(series.media, 'popfeed-tv-tmdb-23');
  assert.equal(series.season, 2);
  assert.equal(series.rating, 8);
  const work = read(files, `media/${series.media}`);
  assert.equal(work.title, 'Islands');
  assert.equal(work.year, 2000);
  assert.equal(work.creditRole, 'Network');
  assert.equal(work.watching, true);
  assert.deepEqual(work.identifiers, { tmdbId: '23' });
  assert.ok(!('watchedEpisodes' in work));
  assert.equal(work.cover, `/media/covers/popfeed-${image('a').ref.$link}.jpg`);
  const fallback = read(normalize([season, ...hidden], false), `media/${series.media}`);
  assert.equal(fallback.title, 'Islands');
  assert.equal(fallback.year, undefined);
  assert.equal(fallback.creator, undefined);
  assert.deepEqual(normalize([list, show, ...hidden], false).get(series.media)?.logs, {});
});

test('Popfeed season and series share a title but keep separate logs when one is edited or removed', () => {
  const season = log('season', {
    creativeWorkType: 'tv_season', title: 'Slow Horses - Season 3',
    identifiers: { tmdbId: '357755', seasonNumber: 3, tmdbTvSeriesId: '95480' },
  });
  const show = log('show', {
    creativeWorkType: 'tv_show', title: 'Slow Horses', identifiers: { tmdbId: '95480' }, rating: 9,
  });
  const groups = normalize([show, season], false);
  const media = 'popfeed-tv-tmdb-95480';
  assert.equal(read(groups, 'log/popfeed-show').media, media);
  assert.equal(read(groups, 'log/popfeed-show').season, undefined);
  assert.equal(read(groups, 'log/popfeed-season').media, media);
  assert.equal(read(groups, 'log/popfeed-season').season, 3);
  const edited = log('season', {
    creativeWorkType: 'tv_episode', title: 'Slow Horses - S3E1',
    identifiers: { tmdbTvSeriesId: '95480', seasonNumber: 3, episodeNumber: 1 },
  });
  assert.deepEqual(normalize([show, edited], false, groups), normalize([show], false));
  assert.equal(normalize([edited], false, groups).size, 0);
});

test('Filmfeed shelves do not invent viewing dates; likes alone and Popfeed books stay off the site', () => {
  const list = row('feed.list', 'queue', { listType: 'movie_watchlist' });
  const watched = row('feed.list', 'past', { listType: 'watched_movies' });
  const film = { title: 'Film', creativeWorkType: 'movie', identifiers: { tmdbId: '9' } };
  const book = { title: 'Book', creativeWorkType: 'book', identifiers: { isbn10: '0123456789' } };
  const groups = normalize([
    list, watched, log('book', book), row('feed.listItem', 'film', { ...film, listUri: list.uri }),
    row('feed.listItem', 'seen', { ...film, identifiers: { tmdbId: '10' }, listUri: watched.uri }),
    row('media.like', 'liked', film), row('book.progress', 'current', book),
    row('media.like', 'other', { ...film, identifiers: { tmdbId: '11' } }),
  ], true);
  assert.deepEqual([...groups.keys()], ['popfeed-movie-tmdb-9', 'popfeed-movie-tmdb-10']);
  assert.equal(read(groups, 'media/popfeed-movie-tmdb-9').watchlist, true);
  assert.equal(read(groups, 'media/popfeed-movie-tmdb-9').favourite, true);
  assert.equal(read(groups, 'media/popfeed-movie-tmdb-10').watched, true);
  for (const group of groups.values()) assert.deepEqual(group.logs, {});
});

test('same-day viewings survive; rating-only Filmfeed reviews do not create posts', () => {
  const film = { title: 'Film', creativeWorkType: 'movie', identifiers: { tmdbId: '9' }, rating: 7 };
  const empty = row('feed.review', 'empty', { createdAt, text: '  ' });
  const note = row('feed.review', 'note', { createdAt, text: 'Spoiler', containsSpoilers: true });
  const first = log('first', { ...film, reviewUri: empty.uri });
  const second = log('second', { ...film, reviewUri: note.uri, isRevisit: true });
  const groups = normalize([empty, first, note, second], false);
  assert.equal(read(groups, 'log/popfeed-first').review, undefined);
  assert.equal(read(groups, 'log/popfeed-first').rating, 7);
  assert.equal(read(groups, 'log/popfeed-second').revisit, true);
  assert.equal(read(groups, 'log/popfeed-second').review?.spoilers, true);
});

test('publish only items tied to a matching system list; never infer a list from its name or an item claim', () => {
  const list = row('feed.list', 'queue', { listType: 'currently_watching_tv_shows' });
  const custom = row('feed.list', 'private', { name: 'Watching', listType: 'custom' });
  const item = { title: 'Public', creativeWorkType: 'tv_show', identifiers: { tmdbId: '9' }, listType: 'currently_watching_tv_shows' };
  const hidden = { ...item, title: 'Private', identifiers: { tmdbId: '8' }, poster: image('d') };
  const files = normalize([
    row('feed.listItem', 'public', { ...item, listUri: list.uri, posterUrl: 'https://example.org/image.jpg' }),
    row('feed.listItem', 'custom', { ...hidden, listUri: custom.uri }),
    row('feed.listItem', 'missing', hidden),
    row('feed.listItem', 'mismatch', { ...hidden, listUri: list.uri, listType: 'custom' }),
    row('media.like', 'unknown', { creativeWorkType: 'tv_show', identifiers: hidden.identifiers }),
    list, custom,
  ], true);
  assert.equal(files.size, 1);
  assert.deepEqual(read(files, 'media/popfeed-tv-tmdb-9'), {
    kind: 'tv', title: 'Public', identifiers: { tmdbId: '9' }, watching: true,
  });
});

test('album likes follow the MusicBrainz group across different releases', () => {
  const album = { creativeWorkType: 'album', identifiers: { mbId: 'group-id', mbReleaseId: 'first' } };
  const files = normalize([
    log('album', { ...album, title: 'Blue', mainCredit: 'Band', mainCreditRole: 'artist' }),
    row('media.like', 'liked', { ...album, identifiers: { mbId: 'group-id', mbReleaseId: 'other' } }),
  ], false);
  const work = read(files, 'media/popfeed-album-mb-group-id');
  assert.equal(work.favourite, true);
  assert.equal(work.kind, 'music');
  assert.deepEqual(work.identifiers, album.identifiers);
});

test('malformed in-scope records cannot generate unsafe paths or invalid diary data', () => {
  const show = { title: 'Night', creativeWorkType: 'tv_show', identifiers: { tmdbId: '45' } };
  for (const record of [
    log('..', show),
    log('bad', { ...show, identifiers: { tmdbId: '../../etc' } }),
    log('date', { ...show, experiencedOn: '2025-02-29' }),
    log('rating', { ...show, rating: 10.5 }),
    log('poster', { ...show, poster: { ...image('e'), ref: { $link: '../escape' } } }),
    log('season', { ...show, creativeWorkType: 'tv_season', identifiers: { seasonNumber: 1 } }),
  ]) assert.throws(() => normalize([record], true));
});

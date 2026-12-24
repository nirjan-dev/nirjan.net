import assert from 'node:assert/strict';
import test from 'node:test';
import { library } from '../src/library.ts';
import { activity, credit, currentState, lists } from '../src/mediaLabels.ts';
import { diaryReviews, reviewFeed } from '../src/reviews.ts';

type File = [string, string];
const show: File = ['./content/media/show.yml', 'kind: tv\ntitle: Show'];
const book: File = ['./content/media/book.yml', 'kind: books\ntitle: Book\npages: 40'];
function log(number: number, fields: string): File {
  return [`./content/log/2026-01-01-${String(number).padStart(8, '0')}.yml`,
    `date: 2025-12-31\nmedia: show\n${fields}`];
}

test('only completions repeat, independently for show, special season and each episode', () => {
  const { diary, works } = library([
    log(1, 'status: started'),
    log(2, 'status: finished\nrating: 8.5'),
    log(3, 'status: finished\nseason: 0'),
    log(4, 'status: finished\nseason: 0\nepisode: 1'),
    log(5, 'status: finished\nseason: 0\nepisode: 2'),
    log(6, 'status: finished\nrating: 0'),
    log(7, 'status: progress\nseason: 0'),
    log(8, 'status: finished\nseason: 0\nepisode: 1\nrating: 10'),
    show,
  ], () => false);
  assert.deepEqual(diary.filter(entry => entry.repeat).map(entry => entry.id), [
    '2026-01-01-00000008', '2026-01-01-00000006',
  ]);
  assert.equal(works[0].rating, 0);
  assert.deepEqual(works[0].history, diary);
});

test('UTC creation time breaks local date ties; unlogged titles stay on the list', () => {
  const { diary, works } = library([
    book, show,
    log(1, 'status: dropped\ncreatedAt: 2026-01-01T18:00:00Z'),
    log(2, 'status: paused\ncreatedAt: 2026-01-01T17:00:00Z'),
    log(3, 'status: started'),
  ], () => false);
  assert.deepEqual(diary.map(entry => entry.status), ['dropped', 'paused', 'started']);
  assert.deepEqual(works.map(work => work.url), ['/tv/show', '/books/book']);
});

test('a flagged first viewing is a rewatch even without an older log', () => {
  const { diary, works } = library([
    ['./content/media/popfeed-film.yml', 'kind: movies\ntitle: Short'],
    ['./content/log/popfeed-first.yml', `media: popfeed-film
date: 2024-10-27
status: finished
revisit: true
source: at://did:example:reader/social.popfeed.feed.log/first`],
  ], () => false);
  assert.equal(activity(works[0], diary[0]), 'Rewatched');
  assert.equal(currentState(works[0]), 'Rewatched');
});

test('list state and reading progress populate shelves without inventing diary entries', () => {
  const { byId, works, diary } = library([
    ['./content/media/film.yml', 'kind: movies\ntitle: Film\nwatchlist: true'],
    ['./content/media/record.yml', 'kind: music\ntitle: Record\nfavourite: true'],
    [book[0], `${book[1]}\nprogress: {status: in_progress, page: 0, percent: 0, updatedAt: 2026-01-02T12:00:00Z}`],
    [show[0], `${show[1]}
creator: Broadcast
creditRole: Network
watching: true
watchedEpisodes:
  - {season: 2, episode: 1}
  - {season: 0, episode: 1}`],
  ], () => false);
  assert.deepEqual(diary, []);
  const selections = Object.fromEntries(lists.map(list => [list.id, works.filter(list.matches).map(work => work.id)]));
  assert.deepEqual(selections, { watchlist: ['film'], favourites: ['record'], 'in-progress': ['book', 'show'] });
  assert.match(currentState(byId.get('book')!), /Reading · Page 0 of 40 · 0%/);
  const series = byId.get('show')!;
  assert.equal(credit(series), 'Network: Broadcast');
  assert.equal(currentState(series), 'Watching · 2 episodes watched');
  assert.deepEqual(series.watchedEpisodes, [{ season: 0, episode: 1 }, { season: 2, episode: 1 }]);
});

test('only the reviewed episode gets a post; review publication and viewing dates stay distinct', () => {
  const { diary, byId } = library([
    show,
    log(1, 'status: finished\nseason: 1\nepisode: 1'),
    ['./content/log/popfeed-second.yml', `media: show
date: 2026-01-02
status: finished
season: 2
episode: 1
episodeTitle: Show - S2E1 - Pilot
review:
  createdAt: 2026-02-08T12:00:00Z
  spoilers: true
  text: Secret ending`],
  ], () => false);
  assert.deepEqual(diary.map(entry => entry.repeat), [false, false]);
  const posts = [...diaryReviews(diary, byId)];
  assert.deepEqual(posts.map(post => post.url), ['/reviews/popfeed-second']);
  const [post] = posts;
  assert.equal(post.title, 'Show - S2E1 - Pilot');
  assert.equal(post.published.toISOString(), '2026-02-08T12:00:00.000Z');
  assert.equal(post.log?.date, '2026-01-02');
  assert.match(post.excerpt, /spoilers/);
  assert.doesNotMatch(post.excerpt, /Secret ending/);
  const feed = reviewFeed(post.review);
  assert.match(feed.description, /spoilers/);
  assert.doesNotMatch(JSON.stringify(feed), /Secret ending/);
});

test('review markup stays plain text in both RSS description and full body', () => {
  const feed = reviewFeed({ text: 'A & B\n<img src=x>', spoilers: false, createdAt: '2026-01-01T12:00:00Z' });
  assert.equal(feed.description, 'A &amp; B &lt;img src=x&gt;');
  assert.equal(feed.content, '<p>A &amp; B<br>&lt;img src=x&gt;</p>');
});

test('invalid YAML, covers, references and scope errors name the offending file', () => {
  const invalid: File[] = [
    ['./content/media/bad.yml', 'kind: music\ntitle: One\ntitle: Two'],
    ['./content/media/bad.yml', 'kind: movies\ntitle: Film\ncover: /media/covers/missing.jpg'],
    ['./content/log/2026-01-01-00000001.yml', 'media: book\ndate: 2026-01-01\nstatus: progress\npage: 41'],
    ['./content/log/2026-01-01-00000002.yml', 'media: missing\ndate: 2026-01-01\nstatus: finished'],
    log(3, 'status: finished\nepisode: 1'),
    log(4, 'status: finished\nrating: 7.1'),
    log(5, 'status: finished\nepisodeTitle: Pilot'),
    log(6, 'status: finished\nreview: {text: Plot, createdAt: 2026-01-02T12:00:00Z}'),
    ['./content/media/bad.yml', 'kind: books\ntitle: Book\npages: 1\nprogress: {status: paused, page: 2, updatedAt: 2026-01-01T12:00:00Z}'],
    ['./content/media/bad.yml', 'kind: music\ntitle: Album\nwatching: true'],
    ['./content/media/bad.yml', 'kind: tv\ntitle: Show\nwatchedEpisodes: [{season: 0, episode: 2}, {season: 0, episode: 2}]'],
    ['./content/log/popfeed-.yml', 'media: show\ndate: 2026-01-01\nstatus: finished'],
  ];
  for (const file of invalid) {
    assert.throws(() => library([show, book, file], () => false),
      error => error instanceof Error && error.message.startsWith(`${file[0]}:`));
  }
});

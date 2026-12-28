import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import { library } from '../src/library.ts';
import { diaryReviews } from '../src/reviews.ts';
import overlaps from '../src/content/overlaps.json' with { type: 'json' };
import { poster, refresh } from '../src/popfeed/pds.ts';
import { normalize } from '../src/popfeed/normalize.ts';

const log = 'social.popfeed.feed.log';
const review = 'social.popfeed.feed.review';
const art = new TextEncoder().encode('cover');
const image = CID.createV1(0x55, await sha256.digest(art)).toString();
const key = (letter: string) => `b${letter.repeat(58)}`;
const createdAt = '2026-01-01T12:00:00.000Z';

function watch(id: string, kind = 'tv_show', cid = key(id)) {
  return {
    id, cid,
    value: {
      $type: log, creativeWorkType: kind, title: 'Test title',
      identifiers: kind === 'album' ? { mbId: 'test-release-group' } : { tmdbId: '123' },
      createdAt, experiencedOn: '2025-12-20', rating: 8,
      poster: { $type: 'blob', ref: { $link: image }, mimeType: 'image/jpeg' },
    },
  };
}
function row<T>({ id, cid, value }: { id: string; cid: string; value: T }, did = 'did:example:owner') {
  return { uri: `at://${did}/${log}/${id}`, cid, value };
}

async function setup(t: TestContext, kind: 'tv_show' | 'movie' | 'album' = 'tv_show') {
  const root = await mkdtemp(join(tmpdir(), 'astro-popfeed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const state = {
    head: 'a', requests: 0, downloads: 0, broken: false, changing: false, corrupt: false,
    logs: [watch('f', kind), watch('s', kind)],
    notes: [{ cid: key('a'), text: 'Version a' }],
  };
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    state.requests++;
    const params = url.searchParams;
    const did = params.get('repo')!;
    switch (url.pathname.split('.').at(-1)) {
      case 'getLatestCommit': return Response.json({ cid: key(state.head) });
      case 'describeRepo': {
        const collections = [];
        if (state.logs.length) collections.push(log);
        if (state.notes.length) collections.push(review);
        return Response.json({ did, collections });
      }
      case 'listRecords': {
        if (params.get('collection') === review) return Response.json({ records: state.notes.map(({ cid, text }) => ({
          uri: `at://${did}/${review}/note`, cid,
          value: { $type: review, logUri: `at://${did}/${log}/f`, createdAt, text },
        })) });
        if (params.has('cursor')) {
          if (state.broken) return new Response(null, { status: 503 });
          if (state.changing) state.head = 'c';
          return Response.json({ records: state.logs.slice(1).map(item => row(item, did)) });
        }
        return Response.json({ records: [row(state.logs[0], did)], cursor: 'more' });
      }
      case 'getBlob':
        assert.equal(params.get('cid'), image);
        state.downloads++;
        return new Response(state.corrupt ? 'bad' : art);
      default: throw new Error(`Unexpected request ${url}`);
    }
  });
  async function load(covers = true) {
    const groups = await refresh(root, covers);
    return library([], () => true, groups);
  }
  return { root, state, load };
}

test('cold import, unchanged head, independent review edit, repeat removal and last title deletion', async t => {
  const { state, load } = await setup(t);
  const initial = await load();
  assert.equal(initial.diary.length, 2);
  assert.equal(initial.diary.find(e => e.id === 'popfeed-f')?.review?.text, 'Version a');
  assert.ok(initial.works[0].cover);
  const before = state.requests;
  assert.deepEqual(await load(), initial);
  assert.equal(state.requests - before, 1);
  state.head = 'b';
  state.logs.pop();
  state.notes[0] = { cid: key('b'), text: 'Version b' };
  const updated = await load();
  assert.deepEqual(updated.diary.map(e => e.review?.text), ['Version b']);
  assert.equal((await load(false)).works[0].cover, undefined);
  state.head = 'd';
  state.logs = [];
  assert.deepEqual((await load()).works, []); // Orphaned review must not keep a title alive.
});

test('a new Filmfeed viewing on the same day as an existing one survives incremental refresh', async t => {
  const { state, load } = await setup(t, 'movie');
  state.logs.pop();
  assert.equal((await load()).diary.length, 1);
  state.head = 'b';
  state.logs.push(watch('s', 'movie'));
  const { works, diary } = await load();
  assert.equal(works[0].kind, 'movies');
  assert.deepEqual(diary.map(entry => [entry.id, entry.repeat]), [['popfeed-s', true], ['popfeed-f', false]]);
  assert.equal(diary[1].review?.text, 'Version a');
});

test('Filmfeed edits replace title, rating, viewing date and review; clearing or deleting a review removes its post', async t => {
  const { state, load } = await setup(t, 'movie');
  state.logs.pop();
  const initial = await load();
  const movie = state.logs[0];
  state.head = 'b';
  movie.cid = key('b');
  Object.assign(movie.value, { title: 'Corrected', rating: 7.5, experiencedOn: '2026-01-01' });
  const edited = await load();
  assert.equal(edited.works[0].url, initial.works[0].url);
  assert.equal(edited.works[0].rating, 7.5);
  assert.equal(edited.diary[0].date, '2026-01-01');
  assert.deepEqual([...diaryReviews(edited.diary, edited.byId)].map(p => [p.title, p.excerpt]), [['Corrected', 'Version a']]);
  state.head = 'c';
  state.notes[0] = { cid: key('c'), text: '   ' };
  const cleared = await load();
  assert.deepEqual([...diaryReviews(cleared.diary, cleared.byId)], []);
  assert.equal(cleared.diary[0].rating, 7.5);
  state.head = 'd';
  state.notes[0] = { cid: key('d'), text: 'Rewritten.' };
  assert.equal((await load()).diary[0].review?.text, 'Rewritten.');
  state.head = 'e';
  state.notes = [];
  const removed = await load();
  assert.deepEqual(removed, cleared);
  assert.deepEqual(await load(), removed);
});

test('correcting a Popfeed album ID moves its listen and review without leaving a stale title', async t => {
  const { state, load } = await setup(t, 'album');
  state.logs.pop();
  const before = await load();
  const album = state.logs[0];
  state.head = 'b';
  album.cid = key('b');
  album.value.identifiers.mbId = 'another-release-group';
  album.value.title = 'Corrected album';
  const corrected = await load();
  assert.equal(corrected.byId.has(before.works[0].id), false);
  assert.deepEqual(corrected.works.map(w => [w.kind, w.title]), [['music', 'Corrected album']]);
  assert.deepEqual([...diaryReviews(corrected.diary, corrected.byId)].map(p => [p.url, p.title]),
    [['/reviews/popfeed-f', 'Corrected album']]);
  state.head = 'c';
  state.logs = [];
  const deleted = await load();
  assert.deepEqual(deleted.works, []);
  assert.deepEqual([...diaryReviews(deleted.diary, deleted.byId)], []);
});

test('only an unedited, paired Filmfeed copy is suppressed while its original exists', async t => {
  const { state, load } = await setup(t, 'movie');
  const { original, copy, cid } = overlaps.find(item => item.collection === 'feed.log')!;
  const duplicate = watch(copy, 'movie', cid);
  state.notes = [];
  state.logs = [watch(original, 'movie', key('f')), duplicate];
  assert.deepEqual((await load()).diary.map(e => e.id), [`popfeed-${original}`]);
  state.head = 'b';
  duplicate.cid = key('b');
  duplicate.value.rating = 4;
  const edited = await load();
  assert.equal(edited.diary.length, 2);
  assert.equal(edited.diary.find(e => e.id === `popfeed-${copy}`)?.rating, 4);
  state.head = 'c';
  state.logs = [watch(copy, 'movie', cid)];
  assert.deepEqual((await load()).diary.map(e => [e.id, e.repeat]), [[`popfeed-${copy}`, false]]);
});

test('duplicate records across PDS pages do not overwrite the last complete cache', async t => {
  const { state, load } = await setup(t);
  const first = await load();
  state.head = 'b';
  state.logs[1] = watch('f', 'tv_show', key('x'));
  await assert.rejects(load(), /duplicate record/);
  state.head = 'a';
  assert.deepEqual(await load(), first);
});

test('new or deleted reviews invalidate only the affected work', () => {
  const a = row(watch('a'));
  const b = row(watch('b'));
  b.value.identifiers.tmdbId = '124';
  const note = { uri: `at://did:example:owner/${review}/note`, cid: key('y'),
    value: { $type: review, logUri: a.uri, createdAt, text: 'New' } };
  const first = normalize([a, b], false);
  const second = normalize([a, b, note], false, first);
  assert.ok(first.has('popfeed-tv-tmdb-124'));
  assert.equal(second.get('popfeed-tv-tmdb-124'), first.get('popfeed-tv-tmdb-124'));
  assert.equal(second.get('popfeed-tv-tmdb-123')?.logs['popfeed-a'].review?.text, 'New');
  assert.deepEqual(normalize([a, b], false, second), first);
});

test('failed pagination and racing PDS changes leave the last complete cache usable', async t => {
  const { state, load } = await setup(t);
  const first = await load();
  state.head = 'b';
  state.broken = true;
  await assert.rejects(load(), /503/);
  state.broken = false;
  state.changing = true;
  await assert.rejects(load(), /changed during pagination/);
  state.head = 'a';
  assert.deepEqual(await load(), first);
});

test('invalid posters are not cached and unchanged posters survive a revision change', async t => {
  const { state, load, root } = await setup(t);
  await load();
  state.corrupt = true;
  await assert.rejects(poster(root, image), /Invalid poster/);
  state.corrupt = false;
  assert.deepEqual(await poster(root, image), art);
  state.head = 'b';
  await load();
  assert.deepEqual(await poster(root, image), Buffer.from(art));
  assert.equal(state.downloads, 2);
});

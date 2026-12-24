import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import { library } from '../src/library.ts';
import { poster, refresh } from '../src/popfeed/pds.ts';
import { normalize } from '../src/popfeed/normalize.ts';

const log = 'social.popfeed.feed.log';
const review = 'social.popfeed.feed.review';
const art = new TextEncoder().encode('cover');
const image = CID.createV1(0x55, await sha256.digest(art)).toString();
const key = (letter: string) => `b${letter.repeat(58)}`;
const createdAt = '2026-01-01T12:00:00.000Z';

async function setup(t: TestContext, kind: 'tv_show' | 'movie' = 'tv_show') {
  const root = await mkdtemp(join(tmpdir(), 'astro-popfeed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const state = { head: 'a', requests: 0, downloads: 0, broken: false, changing: false, corrupt: false };
  const row = (did: string, id: string) => ({
    uri: `at://${did}/${log}/${id}`, cid: key(id),
    value: {
      $type: log, creativeWorkType: kind, identifiers: { tmdbId: '123' }, title: 'Test title',
      createdAt, experiencedOn: '2025-12-20', rating: 8,
      poster: { $type: 'blob', ref: { $link: image }, mimeType: 'image/jpeg' },
    },
  });
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    state.requests++;
    const params = url.searchParams;
    const did = params.get('repo')!;
    const first = row(did, 'f');
    switch (url.pathname.split('.').at(-1)) {
      case 'getLatestCommit': return Response.json({ cid: key(state.head) });
      case 'describeRepo': return Response.json({ did, collections: state.head === 'd' ? [] : [log, review] });
      case 'listRecords': {
        if (params.get('collection') === review) return Response.json({ records: [{
          uri: `at://${did}/${review}/note`, cid: key(state.head),
          value: { $type: review, logUri: first.uri, createdAt, text: `Version ${state.head}` },
        }] });
        if (params.has('cursor')) {
          if (state.broken) return new Response(null, { status: 503 });
          if (state.changing) state.head = 'c';
          return Response.json({ records: state.head === 'a' ? [row(did, 's')] : [] });
        }
        return Response.json({ records: [first], cursor: 'more' });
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
  return { root, state, load, row };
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
  const updated = await load();
  assert.deepEqual(updated.diary.map(e => e.review?.text), ['Version b']);
  assert.equal((await load(false)).works[0].cover, undefined);
  state.head = 'd';
  assert.deepEqual((await load()).works, []);
});

test('a new Filmfeed viewing on the same day as an existing one survives incremental refresh', async t => {
  const { state, load } = await setup(t, 'movie');
  state.head = 'b';
  assert.equal((await load()).diary.length, 1);
  state.head = 'a';
  const { works, diary } = await load();
  assert.equal(works[0].kind, 'movies');
  assert.deepEqual(diary.map(entry => [entry.id, entry.repeat]), [['popfeed-s', true], ['popfeed-f', false]]);
  assert.equal(diary[1].review?.text, 'Version a');
});

test('new or deleted reviews invalidate only the affected work', async t => {
  const { row } = await setup(t);
  const a = row('did:example:owner', 'a');
  const b = row('did:example:owner', 'b');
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

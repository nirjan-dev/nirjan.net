import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { hardcover } from '../src/hardcover/index.ts';
import { library } from '../src/library.ts';
import { diaryReviews } from '../src/reviews.ts';

const updated = '2026-05-02T18:34:22.134001+00:00';
const later = '2026-05-02T18:34:22.134002+00:00';
const edition = {
  id: 841, isbn_10: '0441478123', isbn_13: '9780441478125', asin: null,
  pages: 304, audio_seconds: null, reading_format_id: 1,
  cached_image: { url: 'https://assets.hardcover.app/edition.jpg' },
};
const book = {
  title: 'The Left Hand of Darkness', slug: 'the-left-hand-of-darkness', release_year: 1969,
  pages: 288, audio_seconds: null, cached_image: { url: 'https://assets.hardcover.app/book.jpg' },
  cached_contributors: [
    { contribution: null, author: { name: 'Ursula K. Le Guin' } },
    { contributor_role_name: 'Narrator', author: { name: 'Other' } },
  ],
  cached_tags: { Genre: [{ tag: 'Science fiction' }, { tag: 'Science fiction' }] },
};
const read = {
  id: 98, started_at: null, paused_at: null, finished_at: null, finished_at_precision: null,
  progress: null, progress_pages: null, progress_seconds: null, edition: null,
};
function row(id: number, details: Record<string, unknown> = {}) {
  return {
    id, user_id: 7, book_id: id, privacy_setting_id: 1, status_id: 3, updated_at: updated,
    book, edition, starred: false, rating: null, has_review: false, review_markdown: null,
    reviewed_at: null, review_has_spoilers: false, user_book_reads: [],
    first_started_reading_date: null, last_read_date: null, ...details,
  };
}

type FixtureRow = {
  id: number; user_id: number; privacy_setting_id: number; status_id: number; updated_at: string;
  book_id: number; book: typeof book; rating: number | null; starred: boolean;
  has_review: boolean; review_has_spoilers: boolean; reviewed_at: string | null;
};

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'astro-hardcover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const state = {
    owner: { id: 7, account_privacy_setting_id: 1 }, books: [] as FixtureRow[],
    changes: [] as number[][], fault: '',
  };
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const { operationName, variables, query } = JSON.parse(String(options.body));
    assert.doesNotMatch(query, /private_notes/);
    const { userId, after, afterId, limit, ids } = variables;
    if (operationName === 'Me') return Response.json({ data: { me: state.fault === 'identity' ? [] : [state.owner] } });
    assert.equal(userId, state.owner.id);
    // Return unfiltered records too, to exercise the local privacy boundary.
    switch (operationName) {
      case 'GetLibraryChanges': {
        if (state.fault === 'http') return new Response(null, { status: 503 });
        const page = state.books.filter(b => state.fault === 'stale' || b.updated_at > after || (b.updated_at === after && b.id > afterId))
          .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id - b.id).slice(0, limit);
        state.changes.push(page.map(b => b.id));
        return Response.json({ data: { user_books: page } });
      }
      case 'GetLibraryIds': {
        if (state.fault === 'partial') return Response.json({ data: { user_books: [] }, errors: [{ message: 'server error' }] });
        const user_books = state.books.map(b => ({
          id: b.id, user_id: b.user_id, updated_at: b.updated_at, privacy_setting_id: b.privacy_setting_id,
          status_id: b.status_id, book_id: b.book_id, book: { title: b.book.title, slug: b.book.slug },
          rating: b.rating, starred: b.starred, has_review: b.has_review,
          review_has_spoilers: b.review_has_spoilers, reviewed_at: b.reviewed_at,
        }));
        if (state.fault === 'duplicate') user_books.push(user_books[0]);
        return Response.json({ data: { user_books } });
      }
      case 'GetLibraryByIds': {
        const user_books = state.books.filter(b => ids.includes(b.id));
        if (state.fault === 'missing') user_books.pop();
        if (state.fault === 'repeated') user_books.push(user_books[0]);
        if (state.fault === 'changed') user_books[0] = { ...user_books[0], has_review: false };
        return Response.json({ data: { user_books } });
      }
      default: throw new Error(`Unexpected query ${operationName}`);
    }
  });
  async function load() {
    const groups = await hardcover(root, 'Bearer hc_pat_example');
    return { ...library([], () => false, groups), groups };
  }
  async function cache() {
    const files = await readdir(root);
    return (await Promise.all(files.map(file => readFile(join(root, file), 'utf8')))).join('\n');
  }
  return { state, load, cache };
}

test('rereads keep local dates and one title rating and spoiler review, not one per log', async t => {
  const { state, load, cache } = await setup(t);
  state.books = [row(12, {
    starred: true, rating: 4.25, has_review: true, review_markdown: 'Exile.', review_has_spoilers: true,
    reviewed_at: '2026-05-01T14:30:00.123456', private_notes: 'draft text',
    user_book_reads: [
      { ...read, id: 100, started_at: '2026-04-25', finished_at: '2026-04-25', finished_at_precision: 1 },
      { ...read, id: 99, started_at: '2021-12-16', finished_at: '2022-01-02', finished_at_precision: 1 },
    ],
  })];
  const first = await load();
  assert.deepEqual(first.diary.map(e => [e.date, e.status, e.repeat]), [
    ['2026-04-25', 'finished', true], ['2026-04-25', 'started', false],
    ['2022-01-02', 'finished', false], ['2021-12-16', 'started', false],
  ]);
  const work = first.byId.get('hardcover-12')!;
  assert.equal(work.rating, 8.5);
  assert.deepEqual([...diaryReviews(first.diary, first.byId)].map(p => [p.url, p.excerpt]), [
    ['/reviews/title-hardcover-12', 'This review contains spoilers.'],
  ]);
  assert.equal(work.favourite, true);
  assert.deepEqual(work.review, { text: 'Exile.', spoilers: true, createdAt: '2026-05-01T14:30:00.123456Z' });
  assert.ok(first.diary.every(e => !e.review && !e.rating && !e.createdAt));
  assert.equal(work.creator, 'Ursula K. Le Guin');
  assert.equal(work.year, 1969);
  assert.equal(work.pages, 304);
  assert.deepEqual(work.genres, ['Science fiction']);
  assert.equal(work.identifiers?.isbn13, '9780441478125');
  assert.equal(work.link, 'https://hardcover.app/books/the-left-hand-of-darkness');
  assert.equal(first.groups.get(work.id)?.image, edition.cached_image.url);
  assert.doesNotMatch(await cache(), /draft text|hc_pat_example/);
  assert.deepEqual(await load(), first);
  assert.deepEqual(state.changes.at(-1), []);
});

test('active reading uses current edition totals; undated shelves and imprecise finishes create no fictitious dates', async t => {
  const { state, load } = await setup(t);
  state.books = [
    row(1, { status_id: 1, has_review: true, review_markdown: 'Undated thoughts.' }),
    row(2, { status_id: 2, user_book_reads: [{ ...read, progress_seconds: 1801,
      edition: { reading_format_id: 2, audio_seconds: 5400, pages: null } }] }),
    row(3, { last_read_date: '2021-01-01', user_book_reads: [{ ...read, finished_at: '2021-01-01', finished_at_precision: 3 }] }),
    row(4, { status_id: 4, user_book_reads: [{ ...read, progress_pages: 76, paused_at: '2026-03-12' }] }),
    row(5, { status_id: 5 }), row(6, { status_id: 6 }),
    row(7, { edition: null, first_started_reading_date: '2024-01-01', last_read_date: '2024-01-31' }),
  ];
  const { byId, diary, groups } = await load();
  assert.equal(byId.get('hardcover-1')?.shelf, 'wanted');
  assert.equal(byId.get('hardcover-1')?.review?.text, 'Undated thoughts.');
  assert.deepEqual([...diaryReviews(diary, byId)], []);
  assert.deepEqual(byId.get('hardcover-2')?.progress, { status: 'in_progress', percent: 33, updatedAt: updated });
  assert.equal(byId.get('hardcover-2')?.pages, undefined);
  assert.equal(byId.get('hardcover-3')?.shelf, 'read');
  assert.deepEqual(byId.get('hardcover-4')?.progress, { status: 'paused', page: 76, percent: 25, updatedAt: updated });
  assert.equal(byId.get('hardcover-5')?.shelf, 'dropped');
  assert.equal(byId.has('hardcover-6'), false);
  assert.equal(groups.get('hardcover-7')?.image, book.cached_image.url);
  assert.deepEqual(diary.map(e => [e.status, e.date]), [
    ['paused', '2026-03-12'], ['finished', '2024-01-31'], ['started', '2024-01-01'],
  ]);
});

test('page boundaries, microsecond edits, removals and visibility changes without a cursor bump', async t => {
  const { state, load, cache } = await setup(t);
  state.books = Array.from({ length: 103 }, (_, i) => row(i + 1));
  state.books[3] = row(4, { book: { ...book, title: 'Soon hidden' } });
  const initial = await load();
  assert.equal(initial.works.length, 103);
  assert.ok(state.changes.length > 1);
  state.books[0] = row(1, { updated_at: later, rating: 5 });
  state.books[2] = row(3, { status_id: 6 });
  state.books[3] = row(4, { privacy_setting_id: 2, book: { ...book, title: 'Followers only' } });
  state.books.splice(1, 1);
  const after = await load();
  assert.deepEqual(state.changes.at(-1), [1]);
  assert.equal(after.byId.get('hardcover-1')?.rating, 10);
  for (const id of [2, 3, 4]) assert.equal(after.byId.has(`hardcover-${id}`), false);
  assert.doesNotMatch(await cache(), /Soon hidden|Followers only/);
  state.books[2] = row(4, { rating: 3 });
  assert.equal((await load()).byId.get('hardcover-4')?.rating, 6);
  state.books = [];
  assert.deepEqual((await load()).works, []);
});

test('edited reviews and rereads replace their previous versions; deleting the book removes all posts and logs', async t => {
  const { state, load, cache } = await setup(t);
  const details = { has_review: true, reviewed_at: updated, rating: 3 };
  state.books = [row(1, {
    ...details, review_markdown: 'Old text.',
    user_book_reads: [{ ...read, finished_at: '2024-02-01' }, { ...read, id: 97, finished_at: '2022-02-01' }],
  })];
  const before = await load();
  assert.deepEqual(before.diary.map(e => e.repeat), [true, false]);
  state.books = [row(1, {
    ...details, updated_at: later, review_markdown: 'Replacement.', rating: 4.25,
    user_book_reads: [{ ...read, finished_at: '2024-02-02' }],
  })];
  const edited = await load();
  assert.deepEqual(edited.diary.map(e => [e.date, e.repeat]), [['2024-02-02', false]]);
  assert.equal(edited.works[0].rating, 8.5);
  assert.deepEqual([...diaryReviews(edited.diary, edited.byId)].map(p => [p.url, p.excerpt]),
    [['/reviews/title-hardcover-1', 'Replacement.']]);
  assert.doesNotMatch(await cache(), /Old text/);
  state.books = [];
  const deleted = await load();
  assert.deepEqual(deleted.works, []);
  assert.deepEqual(deleted.diary, []);
  assert.deepEqual([...diaryReviews(deleted.diary, deleted.byId)], []);
  assert.doesNotMatch(await cache(), /Replacement/);
});

test('hiding a review removes the cached text and post even without a newer library timestamp', async t => {
  const { state, load, cache } = await setup(t);
  const details = { reviewed_at: updated, review_markdown: 'Withdrawn.' };
  state.books = [row(1, { ...details, has_review: true })];
  const first = await load();
  assert.equal([...diaryReviews(first.diary, first.byId)][0].excerpt, 'Withdrawn.');
  state.books = [row(1, { ...details, has_review: false })];
  const hidden = await load();
  assert.equal(hidden.works[0].review, undefined);
  assert.deepEqual([...diaryReviews(hidden.diary, hidden.byId)], []);
  assert.doesNotMatch(await cache(), /Withdrawn/);
  assert.deepEqual(await load(), hidden);
});

test('catalog title edits and cleared ratings propagate behind the library cursor', async t => {
  const { state, load } = await setup(t);
  state.books = [row(1, { rating: 3 }), row(2, { updated_at: later })];
  const first = await load();
  assert.equal(first.byId.get('hardcover-1')?.rating, 6);
  const corrected = { ...book, title: 'Corrected title', slug: 'corrected-title' };
  state.books[0] = row(1, { book: corrected, rating: 3 });
  const edited = await load();
  assert.equal(edited.byId.get('hardcover-1')?.title, corrected.title);
  assert.equal(edited.byId.get('hardcover-1')?.link, 'https://hardcover.app/books/corrected-title');
  state.books[0] = row(1, { book: corrected });
  assert.equal((await load()).byId.get('hardcover-1')?.rating, undefined);
});

test('duplicate books or inconsistent republished rows do not replace a complete cache', async t => {
  const { state, load, cache } = await setup(t);
  state.books = [row(2, { updated_at: later })];
  await load();
  const original = await cache();
  state.books.push(row(1, { book_id: 2 }));
  await assert.rejects(load(), /Duplicate Hardcover book/);
  state.books[1] = row(1, { has_review: true, review_markdown: 'Restored.', reviewed_at: updated });
  for (const fault of ['missing', 'duplicate', 'repeated', 'changed']) {
    state.fault = fault;
    await assert.rejects(load(), /Hardcover/, fault);
    assert.equal(await cache(), original);
  }
  state.fault = '';
  assert.equal((await load()).byId.get('hardcover-1')?.review?.text, 'Restored.');
});

test('privacy on first load and account changes invalidate unpublished data and isolate cursors', async t => {
  const { state, load, cache } = await setup(t);
  state.books = [row(1, { privacy_setting_id: 3, review_markdown: 'Secret' }), row(2, { review_markdown: 'Undisclosed' })];
  assert.deepEqual((await load()).works.map(w => w.id), ['hardcover-2']);
  assert.doesNotMatch(await cache(), /Secret|Undisclosed/);
  state.owner.id = 8;
  state.books = [row(1, { user_id: 8, book: { ...book, title: 'Second account' } })];
  assert.deepEqual((await load()).works.map(w => w.title), ['Second account']);
  assert.deepEqual(state.changes.at(-1), [1]);
  state.owner.account_privacy_setting_id = 3;
  assert.deepEqual((await load()).works, []);
  assert.doesNotMatch(await cache(), /Second account/);
});

test('identity, transport, stale cursors and partial GraphQL responses fail closed without committing changes', async t => {
  const { state, load, cache } = await setup(t);
  state.books = [row(1)];
  await load();
  const original = await cache();
  state.fault = 'stale';
  await assert.rejects(load(), /cursor/);
  state.books = [row(1, { rating: 4, updated_at: later })];
  for (const fault of ['http', 'identity', 'partial']) {
    state.fault = fault;
    await assert.rejects(load(), /Hardcover/);
    assert.equal(await cache(), original);
  }
  state.fault = '';
  state.books.push(row(2, { user_id: 8, updated_at: later }));
  await assert.rejects(load(), /different account/);
  assert.equal(await cache(), original);
  state.books.pop();
  assert.equal((await load()).works[0].rating, 8);
});

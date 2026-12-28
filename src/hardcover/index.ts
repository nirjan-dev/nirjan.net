import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'astro/zod';
import { readCache, saveCache } from '../cache.ts';
import type { ImportedGroup } from '../library.ts';

// Hardcover SDK shared/operations/{queries,fragments}/library.graphql. A PAT
// can see private rows; apply the same publication filter to both queries.
const visible = `user_id: { _eq: $userId }, user: { account_privacy_setting_id: { _eq: 1 } },
  privacy_setting_id: { _eq: 1 }, status_id: { _in: [1, 2, 3, 4, 5] }`;
const header = `id user_id privacy_setting_id status_id updated_at
  book_id starred rating has_review review_has_spoilers reviewed_at`;
const fields = `${header}
  review_markdown
  first_started_reading_date last_read_date
  book { title slug release_year pages audio_seconds cached_image cached_contributors cached_tags }
  edition { id isbn_10 isbn_13 asin reading_format_id pages audio_seconds cached_image }
  user_book_reads(order_by: { id: desc }) {
    id started_at finished_at finished_at_precision paused_at progress progress_pages progress_seconds
    edition { reading_format_id pages audio_seconds }
  }`;
const queries = {
  Me: 'query Me { me { id account_privacy_setting_id } }',
  GetLibraryChanges: `query GetLibraryChanges($userId: Int!, $after: timestamptz!, $afterId: Int!, $limit: Int!) {
    user_books(where: { ${visible}, _or: [
      { updated_at: { _gt: $after } }, { updated_at: { _eq: $after }, id: { _gt: $afterId } }
    ] }, order_by: [{ updated_at: asc }, { id: asc }], limit: $limit) { ${fields} }
  }`,
  GetLibraryIds: `query GetLibraryIds($userId: Int!) {
    user_books(where: { ${visible} }) { ${header} book { title slug } }
  }`,
  GetLibraryByIds: `query GetLibraryByIds($userId: Int!, $ids: [Int!]!) {
    user_books(where: { ${visible}, id: { _in: $ids } }) { ${fields} }
  }`,
};

const id = z.int().positive();
const date = z.iso.date().nullable();
const count = z.int().nonnegative().nullable();
const image = z.object({ url: z.url({ protocol: /^https$/ }).nullish() }).nullable();
const format = z.object({ reading_format_id: id, pages: count, audio_seconds: count });
const contributor = z.object({
  author: z.object({ name: z.string().trim().nullish() }).nullish(),
  contribution: z.string().nullish(), contributor_role_name: z.string().nullish(), primary: z.boolean().nullish(),
});
const version = z.object({
  id, user_id: id, privacy_setting_id: id, status_id: id, updated_at: z.iso.datetime({ offset: true }),
});
const listing = version.extend({
  book_id: id, starred: z.boolean(), rating: z.number().min(0).max(5).multipleOf(0.25).nullable(),
  has_review: z.boolean(), review_has_spoilers: z.boolean(),
  reviewed_at: z.iso.datetime({ local: true, offset: true }).nullable(),
  book: z.object({ title: z.string().trim().min(1), slug: z.string().nullable() }),
});
const entry = listing.extend({
  review_markdown: z.string().trim().nullable(),
  first_started_reading_date: date, last_read_date: date,
  book: listing.shape.book.extend({
    release_year: z.int().nullable(),
    pages: count, audio_seconds: count, cached_image: image,
    cached_contributors: z.union([z.array(contributor), z.strictObject({}), z.null()]),
    cached_tags: z.object({ Genre: z.array(z.object({ tag: z.string().trim().optional() })).optional() }).nullable(),
  }),
  edition: format.extend({
    id, isbn_10: z.string().nullable(), isbn_13: z.string().nullable(), asin: z.string().nullable(), cached_image: image,
  }).nullable(),
  user_book_reads: z.array(z.object({
    id, started_at: date, finished_at: date, finished_at_precision: z.int().nullable(), paused_at: date,
    progress: z.number().nullable(), progress_pages: count, progress_seconds: count, edition: format.nullable(),
  })),
});
type Entry = z.infer<typeof entry>;
type Version = z.infer<typeof version>;
type Listing = z.infer<typeof listing>;

function matches(row: Entry | undefined, live: Listing) {
  return row?.updated_at === live.updated_at && row.status_id === live.status_id &&
    row.book_id === live.book_id && row.book.title === live.book.title && row.book.slug === live.book.slug &&
    row.rating === live.rating && row.starred === live.starred && row.has_review === live.has_review &&
    row.review_has_spoilers === live.review_has_spoilers && row.reviewed_at === live.reviewed_at;
}

function normalize(row: Entry): ImportedGroup {
  const { book, edition, user_book_reads: reads, status_id: status } = row;
  const media = `hardcover-${row.book_id}`;
  const identifiers: Record<string, string> = { hardcoverId: String(row.book_id) };
  if (edition) {
    identifiers.hardcoverEditionId = String(edition.id);
    if (edition.isbn_13?.trim()) identifiers.isbn13 = edition.isbn_13.trim();
    if (edition.isbn_10?.trim()) identifiers.isbn10 = edition.isbn_10.trim();
    if (edition.asin?.trim()) identifiers.asin = edition.asin.trim();
  }
  const authors = new Set<string>();
  if (Array.isArray(book.cached_contributors)) {
    for (const credit of book.cached_contributors) {
      const name = credit.author?.name;
      const role = (credit.contributor_role_name ?? credit.contribution ?? '').trim().toLowerCase();
      if (name && credit.primary !== false && (!role || role === 'author' || role === 'writer')) authors.add(name);
    }
  }
  const genres = new Set<string>();
  for (const { tag } of book.cached_tags?.Genre ?? []) if (tag) genres.add(tag);
  const work: ImportedGroup['work'] = {
    kind: 'books', title: book.title, identifiers, genres: [...genres],
    link: book.slug ? `https://hardcover.app/books/${encodeURIComponent(book.slug)}` : `https://hardcover.app/id/book/${row.book_id}`,
  };
  if (authors.size) work.creator = [...authors].join(', ');
  if (book.release_year && book.release_year > 0 && book.release_year <= 9999) work.year = book.release_year;
  if (row.starred) work.favourite = true;
  if (row.rating) work.rating = row.rating * 2;
  // Both fields belong to the title, not to any particular read. Hasura's
  // reviewed_at is a Rails UTC timestamp without a time zone, unlike updated_at.
  if (row.has_review && row.review_markdown) {
    const at = row.reviewed_at;
    work.review = { text: row.review_markdown, spoilers: row.review_has_spoilers };
    if (at) work.review.createdAt = /(?:Z|[+-]\d\d:\d\d)$/.test(at) ? at : `${at}Z`;
  }

  const active = status === 2 || status === 4;
  const current = active ? reads.find(read => !read.finished_at && read.progress !== 100) : undefined;
  const selected = current?.edition ?? edition;
  const audio = selected?.reading_format_id === 2;
  const pages = selected?.pages || book.pages;
  if (!audio && pages) work.pages = pages;
  if (active) {
    const progress: NonNullable<typeof work.progress> = {
      status: status === 4 ? 'paused' : 'in_progress', updatedAt: row.updated_at,
    };
    if (current) {
      const value = audio ? current.progress_seconds : current.progress_pages;
      const total = audio ? selected?.audio_seconds || book.audio_seconds : pages;
      if (!audio && value !== null && (!pages || value <= pages)) progress.page = value;
      const percent = value !== null && total ? Math.floor(value * 100 / total) : current.progress;
      if (percent !== null && percent >= 0 && percent <= 100) progress.percent = Math.floor(percent);
    }
    work.progress = progress;
  } else {
    work.shelf = status === 1 ? 'wanted' : status === 5 ? 'dropped' : 'read';
  }

  const logs: ImportedGroup['logs'] = {};
  function log(readId: number, date: string, status: 'started' | 'paused' | 'finished' | 'dropped') {
    // The library breaks same-day ties by descending key. Keep starts before
    // pauses and finishes, including when a short book is read in one day.
    const order = status === 'started' ? 1 : status === 'paused' ? 2 : 3;
    logs[`hardcover-${row.id}-${String(readId).padStart(10, '0')}-${order}`] = { media, date, status };
  }
  for (const read of reads) {
    if (read.started_at) log(read.id, read.started_at, 'started');
    if (read.paused_at) log(read.id, read.paused_at, 'paused');
    // Month/year precision is stored as the first day, not an actual date.
    if (read.finished_at && (read.finished_at_precision === 1 || read.finished_at_precision === null)) {
      log(read.id, read.finished_at, status === 5 && read === reads[0] ? 'dropped' : 'finished');
    }
  }
  if (row.first_started_reading_date && !reads.some(read => read.started_at)) log(0, row.first_started_reading_date, 'started');
  if (row.last_read_date && status === 3 && !reads.some(read => read.finished_at || read.finished_at_precision === 0)) {
    log(0, row.last_read_date, 'finished');
  }
  return { work, logs, image: edition?.cached_image?.url ?? book.cached_image?.url ?? undefined };
}

// Never round a PostgreSQL microsecond cursor to a JavaScript millisecond.
function micros(timestamp: string) {
  const fraction = /\.(\d+)/.exec(timestamp)?.[1] ?? '';
  return Date.parse(timestamp) * 1000 + Number(fraction.slice(3, 6).padEnd(3, '0'));
}
function newer(a: Version, b: Version) {
  const delta = micros(a.updated_at) - micros(b.updated_at);
  return delta > 0 || (delta === 0 && a.id > b.id);
}

const envelope = z.object({ data: z.unknown(), errors: z.tuple([]).optional(), error: z.never().optional() });
const account = z.object({ me: z.tuple([z.object({ id, account_privacy_setting_id: id })]) });
const rows = z.object({ user_books: z.array(z.unknown()) });
const limit = 100;

export async function hardcover(root: string, token: string): Promise<Map<string, ImportedGroup>> {
  const pat = token.trim().replace(/^Bearer\s+/i, '');
  if (!/^hc_pat_\S+$/.test(pat)) throw new Error('Hardcover requires a scoped personal access token');
  let throttled = false;
  async function request<T>(operation: keyof typeof queries, variables: object, data: z.ZodType<T>): Promise<T> {
    if (throttled) await delay(1000);
    const response = await fetch('https://api.hardcover.app/v1/graphql', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(35000),
      headers: { authorization: `Bearer ${pat}`, 'content-type': 'application/json', 'user-agent': 'nirjan.net media library' },
      body: JSON.stringify({ operationName: operation, query: queries[operation], variables }),
    });
    if (!response.ok) throw new Error(`Hardcover ${operation} failed: HTTP ${response.status}`);
    throttled = response.headers.get('x-ratelimit-remaining') === '0';
    const body = envelope.safeParse(await response.json());
    const result = body.success && data.safeParse(body.data.data);
    if (!result || !result.success) throw new Error(`Hardcover ${operation}: incomplete GraphQL response`);
    return result.data;
  }

  const { me: [owner] } = await request('Me', {}, account);
  const userId = owner.id;
  const file = join(root, `${userId}.json`);
  const previous = await readCache(file);
  const groups = new Map<string, ImportedGroup>();
  if (owner.account_privacy_setting_id !== 1) {
    if (previous) await saveCache(file, '[]');
    return groups;
  }
  function publishable(row: Version) {
    if (row.user_id !== userId) throw new Error('Hardcover returned a different account’s library');
    return row.privacy_setting_id === 1 && row.status_id <= 5;
  }
  const books = new Map<number, Entry>();
  function store(row: Entry) {
    if (!row.has_review) row.review_markdown = null;
    books.set(row.id, row);
  }
  let cursor: Version | undefined;
  if (previous) {
    for (const row of z.array(entry).parse(JSON.parse(previous.toString()))) {
      if (!publishable(row)) continue;
      books.set(row.id, row);
      if (!cursor || newer(row, cursor)) cursor = row;
    }
  }
  let changed = false;
  for (;;) {
    const { user_books } = await request('GetLibraryChanges', {
      userId, after: cursor?.updated_at ?? '1970-01-01T00:00:00Z', afterId: cursor?.id ?? 0, limit,
    }, rows);
    for (const raw of user_books) {
      const row = version.parse(raw);
      if (cursor && !newer(row, cursor)) throw new Error('Hardcover change cursor did not advance');
      cursor = row;
      if (publishable(row)) store(entry.parse(raw));
      else books.delete(row.id);
      changed = true;
    }
    if (user_books.length < limit) break;
  }

  // A catalog rename need not change user_books.updated_at. Check titles
  // and publication flags alongside live IDs before reusing cached reviews.
  const live = new Set<number>();
  const missing: Listing[] = [];
  for (const raw of (await request('GetLibraryIds', { userId }, rows)).user_books) {
    const row = listing.parse(raw);
    if (!publishable(row)) continue;
    if (live.has(row.id)) throw new Error('Duplicate Hardcover library entry');
    live.add(row.id);
    if (!matches(books.get(row.id), row)) missing.push(row);
  }
  for (const key of books.keys()) if (!live.has(key)) {
    books.delete(key);
    changed = true;
  }
  // Re-publication may expose older entries behind the cursor. Fetch only
  // those rows, rejecting any inconsistent or incomplete snapshot.
  for (let i = 0; i < missing.length; i += limit) {
    const pending = new Map<number, Listing>();
    for (let j = i; j < missing.length && j < i + limit; j++) pending.set(missing[j].id, missing[j]);
    const { user_books } = await request('GetLibraryByIds', { userId, ids: [...pending.keys()] }, rows);
    for (const raw of user_books) {
      const row = entry.parse(raw);
      const expected = pending.get(row.id);
      if (!expected || !publishable(row) || !matches(row, expected)) {
        throw new Error('Hardcover library changed during import');
      }
      pending.delete(row.id);
      store(row);
    }
    if (pending.size) throw new Error('Incomplete Hardcover library');
    changed = true;
  }
  for (const row of books.values()) {
    const media = `hardcover-${row.book_id}`;
    if (groups.has(media)) throw new Error('Duplicate Hardcover book');
    groups.set(media, normalize(row));
  }
  if (changed) await saveCache(file, JSON.stringify([...books.values()]));
  return groups;
}

import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import test from 'node:test';
import { covers } from '../src/covers.ts';
import type { ImportedGroup } from '../src/library.ts';

test('artwork is local, cached by URL and never requested from arbitrary origins', async t => {
  const root = await mkdtemp(join(tmpdir(), 'diary-covers-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const books = new Map<string, ImportedGroup>([
    ['book', { work: { kind: 'books', title: 'Novel' }, logs: {}, image: 'https://assets.hardcover.app/1.jpg' }],
    ['other', { work: { kind: 'books', title: 'Other' }, logs: {}, image: 'https://assets.hardcover.app.bad.example/1.jpg' }],
  ]);
  const data = Buffer.from('ffd8ffe00012', 'hex');
  const requests = t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.hostname, 'assets.hardcover.app');
    assert.equal(options.redirect, 'error');
    return new Response(data);
  });
  await covers(books, root);
  const path = books.get('book')!.work.cover!;
  assert.match(path, /^\/media\/covers\/[0-9a-f]{64}\.jpg$/);
  assert.deepEqual(await readFile(join(root, basename(path))), data);
  assert.equal(books.get('other')?.work.cover, undefined);
  delete books.get('book')!.work.cover;
  await covers(books, root);
  assert.equal(books.get('book')?.work.cover, path);
  assert.equal(requests.mock.callCount(), 1);
});

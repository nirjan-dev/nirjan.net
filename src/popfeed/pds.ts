import { readCache, saveCache } from '../cache.ts';
import { join } from 'node:path';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import { z } from 'astro/zod';
import { normalize, type Group } from './normalize.ts';
import overlaps from '../content/overlaps.json' with { type: 'json' };

// Pin the account, not a reassignable handle. No session or app password.
const did = 'did:plc:cpowimaipzi5znpqr7xwaji2';
const collections = ['feed.list', 'feed.listItem', 'feed.log', 'feed.review', 'media.like']
  .map(suffix => `social.popfeed.${suffix}`);
const cid = z.string().regex(/^b[a-z2-7]{58}$/);
const commit = z.object({ cid });
const record = z.object({ uri: z.string(), cid, value: z.record(z.string(), z.unknown()) });
const page = z.object({ records: z.array(record), cursor: z.string().min(1).optional() });
export type RecordRow = z.infer<typeof record>;

async function request(method: string, params: Record<string, string>) {
  const url = new URL(`https://eurosky.social/xrpc/com.atproto.${method}`);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  return response;
}

async function latest() {
  const response = await request('sync.getLatestCommit', { did });
  return commit.parse(await response.json()).cid;
}

async function list(collection: string, records: Map<string, RecordRow>) {
  const params: Record<string, string> = { repo: did, collection, limit: '100' };
  const prefix = `at://${did}/${collection}/`;
  for (;;) {
    const response = await request('repo.listRecords', params);
    const batch = page.parse(await response.json());
    if (!params.cursor && !batch.records.length) throw new Error(`PDS returned an empty advertised collection: ${collection}`);
    for (const row of batch.records) {
      if (row.value.$type !== collection || !row.uri.startsWith(prefix) ||
          !/^[a-zA-Z0-9._~:-]+$/.test(row.uri.slice(prefix.length)) || records.has(row.uri)) {
        throw new Error(`Unexpected or duplicate record in ${collection}`);
      }
      records.set(row.uri, row);
    }
    if (!batch.cursor) return;
    if (!batch.records.length || batch.cursor === params.cursor) throw new Error(`Stalled cursor in ${collection}`);
    params.cursor = batch.cursor;
  }
}

export const cacheDir = '.vercel/cache/popfeed';

// A listRecords cursor orders record keys, not edits. Only skip the listings
// for an identical repository head. Otherwise reconcile the complete key set.
export async function refresh(root: string, covers: boolean) {
  const file = join(root, 'library-v3.json');
  const policy = JSON.stringify(overlaps);
  const [head, bytes] = await Promise.all([latest(), readCache(file)]);
  const saved: { did: string; head: string; covers: boolean; policy: string; groups: [string, Group][] } | undefined =
    bytes && JSON.parse(bytes.toString());
  const previous = saved?.did === did && saved.covers === covers ? new Map(saved.groups) : undefined;
  if (previous && saved?.head === head && saved.policy === policy) return previous;

  const repo = z.object({ did: z.literal(did), collections: z.array(z.string()) })
    .parse(await (await request('repo.describeRepo', { repo: did })).json());
  const records = new Map<string, RecordRow>();
  await Promise.all(collections.filter(name => repo.collections.includes(name)).map(name => list(name, records)));
  if (await latest() !== head) throw new Error('PDS changed during pagination; rebuild to try again');

  // Identical film/date/rating can be two genuine watches. Only suppress a
  // confirmed import copy while its original exists and the copy is unedited.
  for (const { collection, original, copy, cid } of overlaps) {
    const prefix = `at://${did}/social.popfeed.${collection}/`;
    if (records.has(prefix + original) && records.get(prefix + copy)?.cid === cid) records.delete(prefix + copy);
  }
  const groups = normalize(records, covers, previous);
  await saveCache(file, JSON.stringify({ did, head, covers, policy, groups: [...groups] }));
  return groups;
}

// Only requested posters are fetched. Blobs are immutable, so an unchanged
// cover survives edits to the log, its review, and unrelated PDS records.
export async function poster(root: string, id: string) {
  const file = join(root, cid.parse(id));
  const bytes = await readCache(file);
  if (bytes) return bytes;
  const response = await request('sync.getBlob', { did, cid: id });
  const image = new Uint8Array(await response.arrayBuffer());
  if (CID.createV1(0x55, await sha256.digest(image)).toString() !== id) throw new Error(`Invalid poster ${id}`);
  await saveCache(file, image);
  return image;
}

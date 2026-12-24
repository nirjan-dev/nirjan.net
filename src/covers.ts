import { createHash } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import { saveCache } from './cache.ts';
import type { ImportedGroup } from './library.ts';

// Don't turn a remote profile into a general-purpose URL fetcher. Keep
// browser requests local and never forward a provider's credentials.
export const coverDir = '.vercel/cache/artwork';

export async function covers(groups: Map<string, ImportedGroup>, root = coverDir) {
  await mkdir(root, { recursive: true });
  const files = new Map<string, string>();
  for (const file of await readdir(root)) {
    if (/^[0-9a-f]{64}\.(jpg|png|webp|avif)$/.test(file)) files.set(file.slice(0, 64), file);
  }
  const queue = groups.values();
  async function download() {
    for (const group of queue) {
      if (!group.image) continue;
      const url = new URL(group.image);
      if (!['assets.hardcover.app', 'images.hardcover.app'].includes(url.hostname)
          || url.protocol !== 'https:' || url.port || url.username || url.password) continue;
      const name = createHash('sha256').update(url.href).digest('hex');
      const cached = files.get(name);
      if (cached) {
        group.work.cover = `/media/covers/${cached}`;
        continue;
      }
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (response.status === 404 || response.status === 410) continue;
      if (!response.ok) throw new Error(`Cover download failed: HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const signature = bytes.toString('hex', 0, 12);
      const ext = signature.startsWith('ffd8ff') ? 'jpg' : signature.startsWith('89504e470d0a1a0a') ? 'png'
        : /^52494646.{8}57454250$/.test(signature) ? 'webp' : signature.endsWith('6674797061766966') ? 'avif' : undefined;
      if (!ext) throw new Error(`Unsupported cover format from ${url.hostname}`);
      group.work.cover = `/media/covers/${name}.${ext}`;
      await saveCache(`${root}/${name}.${ext}`, bytes);
    }
  }
  await Promise.all(Array.from({ length: Math.min(groups.size, 4) }, download));
}

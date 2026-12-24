import { statSync } from 'node:fs';
import { library, type ImportedGroup } from './library';
import { cacheDir, refresh } from './popfeed/pds';
import { hardcover } from './hardcover';
import { covers } from './covers';

export { kinds, type Work, type Kind, type DiaryEntry, type Status } from './library';

const files = import.meta.glob<string>('./content/{media,log}/**/*.{yml,yaml}', {
  eager: true, query: '?raw', import: 'default',
});
const token = import.meta.env.HARDCOVER_TOKEN;
const publishBooks = import.meta.env.HARDCOVER_PUBLISH === 'true';
if (publishBooks && !token) throw new Error('HARDCOVER_PUBLISH requires HARDCOVER_TOKEN');
if (!publishBooks) console.warn('Hardcover publication disabled. See README for setup.');

const [activity, groups] = await Promise.all([
  refresh(cacheDir, import.meta.env.POPFEED_COVERS === 'true'),
  publishBooks ? hardcover('.vercel/cache/hardcover', token) : new Map<string, ImportedGroup>(),
]);

if (import.meta.env.HARDCOVER_COVERS === 'true') await covers(groups);
for (const [id, group] of activity) groups.set(id, group);
export const posters = new Set<string>();
for (const { work } of groups.values()) if (work.cover) posters.add(work.cover);

export const { works, diary, byId } = library(
  Object.entries(files),
  path => posters.has(path) || !!statSync(`public${path}`, { throwIfNoEntry: false })?.isFile(),
  groups,
);

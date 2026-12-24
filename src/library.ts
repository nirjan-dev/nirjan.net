import { z } from 'astro/zod';
import { parse } from 'yaml';

export const kinds = ['movies', 'tv', 'books', 'music'] as const;
const text = z.string().trim().min(1);
const slug = /^[a-z0-9][a-z0-9_-]*$/;
const positive = z.int().positive();
const date = z.iso.date();
const seasonNumber = z.int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const rating = z.number().min(0).max(10).multipleOf(0.5);
const review = z.strictObject({ text, spoilers: z.boolean(), createdAt: timestamp });
const workSchema = z.strictObject({
  title: text,
  kind: z.enum(kinds),
  link: z.url({ protocol: /^https$/, hostname: /^hardcover\.app$/ }).optional(),
  shelf: z.enum(['wanted', 'dropped', 'read']).optional(),
  rating: rating.optional(),
  review: review.partial({ createdAt: true }).optional(),
  year: positive.max(9999).optional(),
  creator: text.optional(),
  creditRole: text.optional(),
  favourite: z.boolean().optional(),
  watchlist: z.boolean().optional(),
  watched: z.boolean().optional(),
  watching: z.boolean().optional(),
  watchedEpisodes: z.array(z.strictObject({ season: seasonNumber, episode: positive }))
    .refine(values => new Set(values.map(e => `${e.season}:${e.episode}`)).size === values.length, 'Duplicate episode')
    .optional(),
  progress: z.strictObject({
    status: z.enum(['in_progress', 'paused', 'completed']),
    page: z.int().nonnegative().optional(),
    percent: z.number().min(0).max(100).optional(),
    updatedAt: timestamp,
  }).optional(),
  identifiers: z.record(text, text).optional(),
  genres: z.array(text).refine(values => new Set(values).size === values.length, 'Duplicate genre').default([]),
  pages: positive.optional(),
  cover: z.string().regex(/^\/media\/covers\/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp|avif)$/).optional(),
});
const activitySchema = z.strictObject({
  media: z.string().regex(slug),
  date,
  createdAt: z.iso.datetime().optional(),
  status: z.enum(['started', 'progress', 'finished', 'paused', 'dropped']),
  rating: rating.optional(),
  thoughts: text.optional(),
  page: positive.optional(),
  season: seasonNumber.optional(),
  episode: positive.optional(),
  episodeTitle: text.optional(),
  revisit: z.boolean().optional(),
  source: z.string().regex(/^at:\/\/[^/\s]+\/social\.popfeed\.feed\.log\/[A-Za-z0-9._~:-]+$/).optional(),
  review: review.optional(),
});

export type MediaGroup = {
  work: z.input<typeof workSchema>;
  logs: Record<string, z.input<typeof activitySchema>>;
};
export type ImportedGroup = MediaGroup & { image?: string };
export type DiaryEntry = z.infer<typeof activitySchema> & { id: string; repeat: boolean };
export type Work = z.infer<typeof workSchema> & {
  id: string;
  url: string;
  history: DiaryEntry[];
};
export type Kind = Work['kind'];
export type Status = DiaryEntry['status'];

function read<T>(file: string, source: string | object, schema: z.ZodType<T>): T {
  try {
    return schema.parse(typeof source === 'string' ? parse(source) : source);
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}

function newest(a: DiaryEntry, b: DiaryEntry) {
  if (a.date !== b.date) return b.date.localeCompare(a.date);
  if (a.createdAt && b.createdAt) return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return Number(!!b.createdAt) - Number(!!a.createdAt);
}

function* inputs(files: Iterable<[string, string]>, groups: ReadonlyMap<string, MediaGroup>) {
  for (const [file, source] of files) {
    const match = /^\.\/content\/(media|log)\/([^/]+)\.yml$/.exec(file);
    if (!match) throw new Error(`${file}: expected a flat .yml file in content/media or content/log`);
    const [, folder, id] = match;
    yield { file, folder, id, source };
  }
  for (const [id, group] of groups) {
    yield { file: id, folder: 'media', id, source: group.work };
    for (const [key, source] of Object.entries(group.logs)) {
      yield { file: key, folder: 'log', id: key, source };
    }
  }
}

export function library(
  files: Iterable<[string, string]>,
  coverExists: (path: string) => boolean,
  groups: ReadonlyMap<string, MediaGroup> = new Map(),
) {
  const byId = new Map<string, Work>();
  const activities = new Map<string, DiaryEntry>();
  for (const { file, folder, id, source } of inputs(files, groups)) {
    if (folder === 'media') {
      if (!slug.test(id)) throw new Error(`${file}: invalid media ID`);
      if (byId.has(id)) throw new Error(`${file}: duplicate media ID`);
      const data = read(file, source, workSchema);
      if (data.pages !== undefined && data.kind !== 'books') throw new Error(`${file}: pages requires a book`);
      if (data.progress) {
        if (data.kind !== 'books') throw new Error(`${file}: progress requires a book`);
        if (data.pages && data.progress.page !== undefined && data.progress.page > data.pages) {
          throw new Error(`${file}: progress exceeds ${data.pages} pages`);
        }
      }
      if ((data.watching || data.watchedEpisodes?.length) && data.kind !== 'tv') {
        throw new Error(`${file}: watching and watched episodes require a TV show`);
      }
      data.watchedEpisodes?.sort((a, b) => a.season - b.season || a.episode - b.episode);
      if (data.cover && !coverExists(data.cover)) throw new Error(`${file}: missing cover ${data.cover}`);
      byId.set(id, { ...data, id, url: `/${data.kind}/${id}`, history: [] });
    } else {
      const manual = /^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/.test(id) && date.safeParse(id.slice(0, 10)).success;
      if (!manual && !/^(?:popfeed|hardcover)-[a-z0-9][a-z0-9_-]*$/.test(id)) {
        throw new Error(`${file}: invalid diary ID`);
      }
      if (activities.has(id)) throw new Error(`${file}: duplicate log ID`);
      const data = read(file, source, activitySchema);
      activities.set(id, { ...data, id, repeat: data.revisit ?? false });
    }
  }

  const diary = [...activities.values()].sort((a, b) => newest(a, b) || b.id.localeCompare(a.id));
  for (const entry of diary) {
    const { id, media, page, season, episode, rating } = entry;
    const file = `./content/log/${id}.yml`;
    const work = byId.get(media);
    if (!work) throw new Error(`${file}: unknown media ID ${media}`);
    if (page !== undefined) {
      if (work.kind !== 'books') throw new Error(`${file}: page requires a book`);
      if (work.pages !== undefined && page > work.pages) throw new Error(`${file}: page exceeds ${work.pages} pages`);
    }
    if (entry.episodeTitle && episode === undefined) throw new Error(`${file}: episode title requires episode`);
    if (episode !== undefined && season === undefined) throw new Error(`${file}: episode requires season`);
    if (season !== undefined && work.kind !== 'tv') throw new Error(`${file}: season requires a TV show`);
    if (season === undefined && rating !== undefined) work.rating ??= rating;
    work.history.push(entry);
  }

  const works = [...byId.values()];
  for (const { history } of works) {
    if (history.length < 2) continue;
    const finished = new Set<string>();
    for (let i = history.length - 1; i >= 0; i--) {
      const entry = history[i];
      if (entry.status !== 'finished') continue;
      const scope = `${entry.season ?? ''}:${entry.episode ?? ''}`;
      entry.repeat ||= finished.has(scope);
      finished.add(scope);
    }
  }
  works.sort((a, b) => {
    const left = a.history[0];
    const right = b.history[0];
    if (!left && right) return 1;
    if (left && !right) return -1;
    return (left && right && newest(left, right)) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
  return { works, diary, byId };
}

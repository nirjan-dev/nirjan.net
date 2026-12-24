import { z } from 'astro/zod';
import type { MediaGroup } from '../library.ts';
import type { RecordRow } from './pds.ts';

const systemLists: Record<string, string> = {
  watched_movies: 'movie',
  movie_watchlist: 'movie',
  currently_watching_tv_shows: 'tv_show',
  listened_albums_and_eps: 'album',
};
const extensions: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif',
};
const text = z.string().trim().min(1);
const timestamp = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString());
const rkey = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,199}$/);
const season = z.object({ seasonNumber: z.int().nonnegative() });
const episode = season.extend({ episodeNumber: z.int().positive() });
const watchedList = z.array(episode);
const metadata = z.object({
  title: text,
  mainCredit: text.optional(),
  mainCreditRole: text.optional(),
  genres: z.array(text).optional(),
  releaseDate: z.union([z.iso.datetime({ offset: true }), z.iso.date(), z.string().regex(/^\d{4}$/)]).optional(),
});
const poster = z.object({
  $type: z.literal('blob'),
  ref: z.object({ $link: z.string().regex(/^b[a-z2-7]{58}$/) }),
  mimeType: text,
});
const log = z.object({
  experiencedOn: z.iso.date(),
  createdAt: timestamp,
  rating: z.number().min(0).max(10).multipleOf(0.5).optional(),
  isRevisit: z.boolean().optional(),
  reviewUri: text.optional(),
});
const review = z.object({
  text: z.string().trim(),
  containsSpoilers: z.boolean().default(false),
  createdAt: timestamp,
});

const providerId = z.union([z.int().positive(), z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/)]).transform(String);
const identifiers = z.object({
  tmdbId: providerId.optional(), imdbId: providerId.optional(), tmdbTvSeriesId: providerId.optional(),
  mbId: providerId.optional(), mbReleaseId: providerId.optional(),
});

const workType = z.enum(['movie', 'tv_show', 'tv_season', 'tv_episode', 'album']);
type WorkType = z.infer<typeof workType>;
interface Identity {
  kind: 'movies' | 'tv' | 'music';
  media: string;
  identifiers: Record<string, string>;
}

function identify(type: WorkType, raw: unknown) {
  const ids = identifiers.parse(raw);
  function work(kind: Identity['kind'], provider: string, id: string | undefined, fields: Record<string, string | undefined>) {
    if (!id) throw new Error(`Missing provider ID for ${type}`);
    const identifiers: Record<string, string> = {};
    for (const [key, value] of Object.entries(fields)) if (value) identifiers[key] = value;
    return { kind, media: `popfeed-${provider}-${id.toLowerCase()}`, identifiers };
  }
  switch (type) {
    case 'movie': return work('movies', 'movie-tmdb', ids.tmdbId, { tmdbId: ids.tmdbId, imdbId: ids.imdbId });
    case 'tv_show': return work('tv', 'tv-tmdb', ids.tmdbId, { tmdbId: ids.tmdbId, imdbId: ids.imdbId });
    case 'tv_episode':
    case 'tv_season': return work('tv', 'tv-tmdb', ids.tmdbTvSeriesId, { tmdbId: ids.tmdbTvSeriesId });
    case 'album': return work('music', ids.mbId ? 'album-mb' : 'album-mb-release', ids.mbId ?? ids.mbReleaseId,
      { mbId: ids.mbId, mbReleaseId: ids.mbReleaseId });
  }
}

function coverPath(value: unknown) {
  const image = poster.parse(value);
  if (Object.hasOwn(extensions, image.mimeType)) return `/media/covers/popfeed-${image.ref.$link}.${extensions[image.mimeType]}`;
}

function creditRole(role: string | undefined) {
  switch (role?.toLowerCase()) {
    case 'network': return 'Network';
    case 'artist': return 'Artist';
    default: return role;
  }
}

interface Source extends Identity {
  row: RecordRow;
  type: WorkType;
  part: boolean;
  details?: z.infer<typeof metadata>;
  listType?: string;
  entry?: z.infer<typeof log>;
  rank: number;
  date?: string;
}

function source(row: RecordRow, lists: Map<string, string>): Source | undefined {
  const { value } = row;
  if (value.$type === 'social.popfeed.feed.list' || value.$type === 'social.popfeed.feed.review') return;
  const type = workType.safeParse(value.creativeWorkType).data;
  if (!type) return;
  let listType: string | undefined;
  let entry: z.infer<typeof log> | undefined;
  switch (value.$type) {
    case 'social.popfeed.feed.listItem':
      listType = typeof value.listUri === 'string' ? lists.get(value.listUri) : undefined;
      if (!listType || systemLists[listType] !== type || (value.listType !== undefined && value.listType !== listType)) return;
      break;
    case 'social.popfeed.feed.log': entry = log.parse(value); break;
    case 'social.popfeed.media.like': break;
    default: return;
  }
  const part = type === 'tv_episode' || type === 'tv_season';
  const details = entry || listType ? metadata.parse(value) : undefined;
  // Prefer whole-work records over season/episode snapshots, then logs over cached list metadata.
  const rank = part ? 3 : entry ? 0 : listType ? 1 : 2;
  const date = entry?.createdAt ?? (value.addedAt === undefined ? undefined : timestamp.parse(value.addedAt));
  return { ...identify(type, value.identifiers), row, type, part, details, listType, entry, rank, date };
}

// Match the JSON cache on the first build, too: absent fields are omitted.
function compact<T extends object>(value: T): T {
  for (const key in value) if (value[key] === undefined) delete value[key];
  return value;
}

export type Group = MediaGroup & { fingerprint: string };

export function normalize(
  records: readonly RecordRow[] | ReadonlyMap<string, RecordRow>,
  covers: boolean,
  previous?: ReadonlyMap<string, Group>,
) {
  const lists = new Map<string, string>();
  const reviews = new Map<string, RecordRow>();
  const byLog = new Map<string, RecordRow>();
  for (const row of records.values()) {
    const { $type, listType, logUri } = row.value;
    if ($type === 'social.popfeed.feed.list' && typeof listType === 'string' && Object.hasOwn(systemLists, listType)) {
      lists.set(row.uri, listType);
    }
    if ($type === 'social.popfeed.feed.review') {
      reviews.set(row.uri, row);
      if (typeof logUri === 'string') {
        const previous = byLog.get(logUri);
        if (!previous || previous.uri < row.uri) byLog.set(logUri, row);
      }
    }
  }

  const works = new Map<string, Source[]>();
  for (const row of records.values()) {
    const item = source(row, lists);
    if (!item) continue;
    const group = works.get(item.media);
    if (group) group.push(item);
    else works.set(item.media, [item]);
  }

  function linkedReview({ entry, row }: Source) {
    return entry?.reviewUri ? reviews.get(entry.reviewUri) : byLog.get(row.uri);
  }

  const result = new Map<string, Group>();
  for (const [media, group] of works) {
    group.sort((a, b) => a.rank - b.rank || (b.date ?? '').localeCompare(a.date ?? '') || b.row.uri.localeCompare(a.row.uri));
    const primary = group.find(item => item.details);
    if (!primary?.details) continue; // Likes carry IDs, not publishable titles.
    // The same viewing can gain or lose a review without the log CID changing.
    const fingerprint = JSON.stringify([covers, ...group.map(item => [
      item.row.uri, item.row.cid, item.listType, linkedReview(item)?.cid,
    ])]);
    const cached = previous?.get(media);
    if (cached?.fingerprint === fingerprint) {
      result.set(media, cached);
      continue;
    }
    const logs: MediaGroup['logs'] = {};
    const { kind, details } = primary;
    const title = primary.part ? details.title.replace(/ - (?:Season \d+|S\d+E\d+(?: - .*)?)$/i, '') : details.title;
    const episodes = new Map<string, { season: number; episode: number }>();
    function watched({ seasonNumber: season, episodeNumber: number }: z.infer<typeof episode>) {
      episodes.set(`${season}:${number}`, { season, episode: number });
    }
    let cover: string | undefined;
    let credit: z.infer<typeof metadata> | undefined;
    let releaseDate: string | undefined;
    let genres: string[] | undefined;
    let favourite = false;
    let watching = false;
    let watchedMovie = false;
    let watchlist = false;
    for (const item of group) {
      const { row: { uri, value }, entry } = item;
      if (!item.details) {
        favourite = true;
        continue;
      }
      watching ||= item.listType === 'currently_watching_tv_shows';
      watchedMovie ||= item.listType === 'watched_movies';
      watchlist ||= item.listType === 'movie_watchlist';
      if (item.details.mainCredit) credit ??= item.details;
      if (!item.part) releaseDate ??= item.details.releaseDate;
      if (item.details.genres?.length) genres ??= item.details.genres;
      if (covers && !cover && value.poster) cover = coverPath(value.poster);
      if (item.listType && kind === 'tv' && value.watchedEpisodes !== undefined) {
        for (const position of watchedList.parse(value.watchedEpisodes)) watched(position);
      }
      if (!entry) continue;
      const key = rkey.parse(uri.slice(uri.lastIndexOf('/') + 1));
      const position = item.type === 'tv_episode' ? episode.parse(value.identifiers) : undefined;
      if (position) watched(position);
      const seasonNumber = item.type === 'tv_season' ? season.parse(value.identifiers).seasonNumber : position?.seasonNumber;
      const linked = linkedReview(item);
      // Filmfeed creates a review record even for a rating without a written review.
      const body = linked && (linked.value.logUri === undefined || linked.value.logUri === uri)
        && (!linked.value.creativeWorkType || linked.value.creativeWorkType === item.type)
        ? review.parse(linked.value) : undefined;
      logs[`popfeed-${key}`] = compact({
        media, date: entry.experiencedOn, createdAt: entry.createdAt, status: 'finished',
        rating: entry.rating, revisit: entry.isRevisit, season: seasonNumber, episode: position?.episodeNumber,
        episodeTitle: position ? item.details.title : undefined,
        review: body?.text ? { text: body.text, spoilers: body.containsSpoilers, createdAt: body.createdAt } : undefined,
        source: uri,
      });
    }
    const watchedEpisodes = [...episodes.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
    const work: MediaGroup['work'] = {
      kind, title, year: releaseDate ? Number(releaseDate.slice(0, 4)) || undefined : undefined,
      creator: credit?.mainCredit, creditRole: creditRole(credit?.mainCreditRole), identifiers: primary.identifiers,
      genres: genres && [...new Set(genres)], cover,
      favourite: favourite || undefined, watching: watching || undefined,
      watched: watchedMovie || undefined, watchlist: watchlist || undefined,
      watchedEpisodes: watchedEpisodes.length ? watchedEpisodes : undefined,
    };
    result.set(media, { fingerprint, work: compact(work), logs });
  }
  return result;
}

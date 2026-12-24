import type { DiaryEntry, Kind, Work } from './media';

export const shelves = {
  movies: {
    name: 'Movies', label: 'Film', credit: 'Directed by',
    intro: 'Films I’ve seen and the ones I’ve been meaning to watch.',
    active: 'Watching', finished: 'Watched', again: 'Rewatched',
  },
  tv: {
    name: 'TV shows', label: 'TV', credit: 'Created by',
    intro: 'Shows I’m following, one season or episode at a time.',
    active: 'Watching', finished: 'Watched', again: 'Rewatched',
  },
  books: {
    name: 'Books', label: 'Book', credit: 'By',
    intro: 'What I’m reading, what I’ve finished and what’s on my shelf.',
    active: 'Reading', finished: 'Read', again: 'Reread',
  },
  music: {
    name: 'Music', label: 'Album', credit: 'By',
    intro: 'Albums I’ve listened to and the ones I keep coming back to.',
    active: 'Listening', finished: 'Listened', again: 'Listened again',
  },
} satisfies Record<Kind, object>;

function inProgress(work: Work) {
  if (work.progress) return work.progress.status !== 'completed';
  if (work.shelf) return false;
  if (work.watching !== undefined) return work.watching;
  const latest = work.history[0];
  return !!latest && (latest.status === 'started' || latest.status === 'progress' || latest.status === 'paused'
    || (latest.status === 'finished' && latest.season !== undefined));
}

export const lists = [
  { id: 'in-progress', name: 'In progress', intro: 'What I’m in the middle of, including things I’ve put on pause.', matches: inProgress },
  { id: 'watchlist', name: 'Watchlist', intro: 'What I’d like to watch next.', matches: (work: Work) => work.watchlist },
  { id: 'favourites', name: 'Favourites', intro: 'The films, shows, books and albums I love.', matches: (work: Work) => work.favourite },
] as const;

export function credit(work: Work) {
  if (!work.creator) return;
  const role = work.creditRole?.toLowerCase() === 'network' ? 'Network:' : shelves[work.kind].credit;
  return `${role} ${work.creator}`;
}

// Finishing an episode or season doesn't mean finishing the entire show.
export function activity(work: Work, entry: DiaryEntry, overview = false) {
  const shelf = shelves[work.kind];
  switch (entry.status) {
    case 'started': return overview ? shelf.active : 'Started';
    case 'progress': return shelf.active;
    case 'paused': return 'Paused';
    case 'dropped': return 'Dropped';
    case 'finished':
      if (overview && entry.season !== undefined) return shelf.active;
      return entry.repeat ? shelf.again : shelf.finished;
  }
}

export function seasonName(season: number) {
  return season === 0 ? 'Specials' : `Season ${season}`;
}

export function position(work: Work, entry: Pick<DiaryEntry, 'page' | 'season' | 'episode'>) {
  if (entry.page !== undefined) return `Page ${entry.page}${work.pages ? ` of ${work.pages}` : ''}`;
  if (entry.season !== undefined) {
    const season = seasonName(entry.season);
    return entry.episode ? `${season}, episode ${entry.episode}` : season;
  }
}

export function currentState(work: Work) {
  const { progress, watchedEpisodes, history: [latest] } = work;
  const labels = [];
  if (progress) {
    labels.push({ in_progress: 'Reading', paused: 'Paused', completed: 'Read' }[progress.status]);
    if (progress.page !== undefined) labels.push(position(work, progress));
    if (progress.percent !== undefined) labels.push(`${progress.percent}%`);
  } else if (work.shelf) {
    labels.push({ wanted: 'Want to read', dropped: 'Dropped', read: 'Read' }[work.shelf]);
  } else if (work.watching) {
    labels.push('Watching');
  } else if (latest) {
    labels.push(activity(work, latest, true), position(work, latest));
  } else if (work.watched) {
    labels.push(shelves.movies.finished);
  }
  if (watchedEpisodes?.length) {
    const count = watchedEpisodes.length;
    labels.push(`${count} episode${count === 1 ? '' : 's'} watched`);
  }
  if (work.watchlist) labels.push('On my watchlist');
  if (work.favourite) labels.push('Favourite');
  return labels.length ? labels.filter(Boolean).join(' · ') : 'On my list';
}

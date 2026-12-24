import { escapeText } from 'entities';
import type { DiaryEntry, Work } from './media';
import { position, shelves } from './mediaLabels.ts';
import { sections } from './sections.ts';

type Review = NonNullable<DiaryEntry['review']>;
const section = sections.find(item => item.id === 'reviews')!;
export const calendar = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

export function summary(text: string) {
  const plain = text.replace(/\s+/g, ' ').trim();
  if (plain.length <= 160) return plain;
  return `${plain.slice(0, 160).replace(/\s+\S*$/, '')}…`;
}

export function reviewUrl(id: string) {
  return `/reviews/${id}`;
}

export function reviewExcerpt(review: Review) {
  return review.spoilers ? 'This review contains spoilers.' : summary(review.text);
}

// RSS readers can render descriptions as HTML and don't reliably hide collapsed content.
export function reviewFeed(review: Review) {
  const description = escapeText(reviewExcerpt(review));
  if (review.spoilers) return { description };
  return { description, content: `<p>${escapeText(review.text).replace(/\r?\n/g, '<br>')}</p>` };
}

function post(work: Work, review: Review, log?: DiaryEntry) {
  const title = log?.episodeTitle ?? (log?.season === undefined ? work.title : `${work.title} · ${position(work, log)}`);
  const slug = log?.id ?? `title-${work.id}`;
  const published = new Date(review.createdAt);
  return {
    section, slug, url: reviewUrl(slug), title, published, date: calendar.format(published),
    label: `${shelves[work.kind].label} review`, excerpt: reviewExcerpt(review), work, log, review,
  };
}

export function* diaryReviews(diary: DiaryEntry[], byId: Map<string, Work>) {
  for (const log of diary) {
    if (log.review) yield post(byId.get(log.media)!, log.review, log);
  }
  for (const work of byId.values()) {
    const review = work.review;
    if (review?.createdAt) yield post(work, { ...review, createdAt: review.createdAt });
  }
}

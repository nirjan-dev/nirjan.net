import type { MarkdownInstance } from 'astro';
import { z } from 'astro/zod';
import { decodeHTML } from 'entities';
import sanitize from 'sanitize-html';
import { byId, diary } from './media';
import { shelves } from './mediaLabels';
import { calendar, diaryReviews, summary } from './reviews';
import { sections } from './sections';

const text = z.string().trim().min(1);
const common = z.strictObject({
  publishDate: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).transform(value => new Date(value)),
  title: text,
  excerpt: text.optional(),
});
const schema = {
  blog: common,
  notes: common.partial({ title: true }),
  reviews: common.extend({
    kind: z.enum(['Film', 'TV', 'Book', 'Album']),
    media: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/).optional(),
  }),
};

// Sveltia drafts live on PR branches. Render the checked-out revision, including on previews.
const files = import.meta.glob<MarkdownInstance<Record<string, unknown>>>('./content/**/*.md', { eager: true });
async function readEntry([file, page]: [string, MarkdownInstance<Record<string, unknown>>]) {
  const [, , folder, filename] = file.split('/');
  const section = sections.find(item => item.id === folder);
  if (!section || !/^[a-z0-9][a-z0-9_-]*\.md$/.test(filename) || !page.rawContent().trim()) {
    throw new Error(`${file}: expected content/<section>/<slug>.md with a nonempty Markdown body`);
  }
  const result = schema[section.id].safeParse(page.frontmatter);
  if (!result.success) throw new Error(`${file}: ${result.error.message}`);
  const data = result.data;
  const slug = filename.slice(0, -3);
  const html = await page.compiledContent();
  const date = calendar.format(data.publishDate);
  const title = data.title ?? `Note from ${date}`;
  // An independent review survives a removed or private diary title.
  const linkedTitle = 'media' in data && typeof data.media === 'string' ? byId.get(data.media) : undefined;
  if (linkedTitle && 'kind' in data && shelves[linkedTitle.kind].label !== data.kind) {
    throw new Error(`${file}: ${linkedTitle.title} is not a ${data.kind}`);
  }
  return {
    section, slug, title, date, html, hasTitle: Boolean(data.title), linkedTitle,
    url: `/${section.id}/${slug}`,
    published: data.publishDate,
    label: 'kind' in data ? `${data.kind} review` : section.label,
    excerpt: data.excerpt ?? (summary(decodeHTML(sanitize(html, { allowedTags: [] }))) || title),
  };
}

const authored = await Promise.all(Object.entries(files).map(readEntry));
export const reviewsByTitle = Map.groupBy(
  authored.filter(entry => entry.linkedTitle),
  entry => entry.linkedTitle!.id,
);
export const writing = [...authored, ...diaryReviews(diary, byId)]
  .sort((a, b) => b.published.getTime() - a.published.getTime() || a.url.localeCompare(b.url));
export type Entry = (typeof writing)[number];

for (const entry of writing) {
  if (!('review' in entry)) continue;
  const file = `./content/reviews/${entry.slug}.md`;
  if (Object.hasOwn(files, file)) throw new Error(`${file}: review URL conflicts with content/log/${entry.slug}.yml`);
}

import type { MarkdownInstance } from 'astro';
import { z } from 'astro/zod';
import { decodeHTML } from 'entities';
import sanitize from 'sanitize-html';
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
  reviews: common.extend({ kind: z.enum(['Film', 'TV', 'Book', 'Album']) }),
};
const calendar = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

function summary(html: string) {
  const plain = decodeHTML(sanitize(html, { allowedTags: [] })).replace(/\s+/g, ' ').trim();
  if (plain.length <= 160) return plain;
  return `${plain.slice(0, 160).replace(/\s+\S*$/, '')}…`;
}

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
  return {
    section, slug, title, date, html,
    url: `/${section.id}/${slug}`,
    published: data.publishDate,
    label: 'kind' in data ? `${data.kind} review` : section.label,
    excerpt: data.excerpt ?? (summary(html) || title),
  };
}

export const writing = (await Promise.all(Object.entries(files).map(readEntry)))
  .sort((a, b) => b.published.getTime() - a.published.getTime() || a.url.localeCompare(b.url));
export type Entry = (typeof writing)[number];

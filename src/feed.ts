import rss from '@astrojs/rss';
import sanitize from 'sanitize-html';
import type { Section } from './sections';
import { writing } from './writing';

export function feed(site: URL, section?: Section) {
  const entries = section ? writing.filter(entry => entry.section.id === section.id) : writing;
  return rss({
    site: section ? new URL(`/${section.id}`, site) : site,
    title: section ? `${section.name} · Nirjan Khadka` : 'Nirjan Khadka',
    description: section?.description ?? 'Blog posts, notes and reviews by Nirjan Khadka.',
    trailingSlash: false,
    items: entries.map(entry => {
      const link = new URL(entry.url, site).href;
      return {
        link, title: entry.title, pubDate: entry.published, description: entry.excerpt,
        categories: [entry.label],
        content: sanitize(entry.html, {
          allowedTags: [...sanitize.defaults.allowedTags, 'img'],
          transformTags: {
            '*': (tagName, attribs) => {
              const key = tagName === 'img' ? 'src' : 'href';
              const value = attribs[key];
              if (value && URL.canParse(value, link)) attribs[key] = new URL(value, link).href;
              return { tagName, attribs };
            },
          },
        }),
      };
    }),
  });
}

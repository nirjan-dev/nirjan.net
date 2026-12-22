import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://nirjan.net',
  integrations: [sitemap()],
  trailingSlash: 'never',
  devToolbar: { enabled: false },
});

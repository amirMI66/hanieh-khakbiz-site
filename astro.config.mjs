import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://haniehkhakbiz.ca', // TODO: final domain (also in src/site.config.ts and wrangler.jsonc)
  trailingSlash: 'always',
  build: { format: 'directory', inlineStylesheets: 'auto', assets: 'assets' },
  integrations: [
    sitemap(),
  ],
});

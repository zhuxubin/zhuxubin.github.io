import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { unified } from '@astrojs/markdown-remark';
import remarkCallouts from './src/lib/remark-callouts.mjs';
import rehypeBasePaths from './src/lib/rehype-base-paths.mjs';
import rehypeTableWrapper from './src/lib/rehype-table-wrapper.mjs';

const site = 'https://zhuxubin.github.io';
const base = '/web';

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  integrations: [sitemap()],
  markdown: {
    processor: unified({
      remarkPlugins: [remarkCallouts],
      rehypePlugins: [[rehypeBasePaths, { base }], rehypeTableWrapper],
    }),
    shikiConfig: {
      theme: 'github-dark',
      wrap: true,
    },
  },
});

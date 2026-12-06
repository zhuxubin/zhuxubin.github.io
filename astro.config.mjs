import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { unified } from '@astrojs/markdown-remark';
import remarkCallouts from './src/lib/remark-callouts.mjs';
import rehypeTableWrapper from './src/lib/rehype-table-wrapper.mjs';

const site = 'https://zhuxubin.github.io';

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  site,
  trailingSlash: 'always',
  integrations: [sitemap()],
  markdown: {
    processor: unified({
      remarkPlugins: [remarkCallouts],
      rehypePlugins: [rehypeTableWrapper],
    }),
    shikiConfig: {
      theme: 'github-dark',
      wrap: true,
    },
  },
});

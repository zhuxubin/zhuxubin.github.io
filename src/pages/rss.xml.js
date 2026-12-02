import rss from '@astrojs/rss';
import { getPublishedPosts } from '../lib/posts';
import { site } from '../lib/site';

const base = import.meta.env.BASE_URL;

export async function GET(context) {
  const posts = await getPublishedPosts();

  return rss({
    title: site.title,
    description: site.description,
    site: new URL(base, context.site),
    items: posts.map((post) => ({
      title: post.data.title,
      pubDate: post.data.date,
      description: post.data.description,
      link: `${base}posts/${post.id}/`,
      categories: post.data.tags,
    })),
    customData: '<language>zh-cn</language>',
  });
}

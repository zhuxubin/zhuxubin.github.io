import { getCollection, type CollectionEntry } from 'astro:content';

export const PAGE_SIZE = 10;

export type Post = CollectionEntry<'posts'>;

/** 已发布文章（排除草稿），按日期倒序。 */
export async function getPublishedPosts(): Promise<Post[]> {
  const posts = await getCollection('posts', ({ data }) => !data.draft);
  return posts.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

/** 全部文章用到的标签及出现次数，按次数降序、名称升序。 */
export function collectTags(posts: Post[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const post of posts) {
    for (const tag of post.data.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
}

export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

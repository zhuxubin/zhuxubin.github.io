const base = import.meta.env.BASE_URL.replace(/\/$/, '');

/** 把站点内路径补成带 base 前缀的绝对路径；外链原样返回。 */
export function url(path: string): string {
  if (/^(?:[a-z]+:)?\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}

/** 首页、列表页、详情页、标签页、项目页的地址约定。 */
export const routes = {
  home: () => url('/'),
  posts: (page = 1) =>
    page <= 1 ? url('/posts/') : url(`/posts/page/${page}/`),
  post: (slug: string) => url(`/posts/${slug}/`),
  tags: () => url('/tags/'),
  tag: (tag: string) => url(`/tags/${encodeURIComponent(tag)}/`),
  projects: () => url('/projects/'),
  about: () => url('/about/'),
  rss: () => url('/rss.xml'),
};

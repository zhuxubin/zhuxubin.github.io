/**
 * 给 Markdown 里以 / 开头的链接和图片补上站点 base 前缀，
 * 这样部署在 https://<user>.github.io/<repo>/ 子路径下时也能正确指向。
 */
export default function rehypeBasePaths({ base = '/' } = {}) {
  const prefix = base.replace(/\/$/, '');
  if (!prefix) return () => {};

  return (tree) => {
    walk(tree, (node) => {
      if (node.type !== 'element') return;
      if (node.tagName !== 'a' && node.tagName !== 'img') return;

      const prop = node.tagName === 'a' ? 'href' : 'src';
      const value = node.properties?.[prop];
      if (typeof value !== 'string') return;
      if (!value.startsWith('/') || value.startsWith('//')) return;
      if (value.startsWith(`${prefix}/`) || value === prefix) return;

      node.properties[prop] = `${prefix}${value}`;
    });
  };
}

function walk(node, fn) {
  fn(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) walk(child, fn);
  }
}

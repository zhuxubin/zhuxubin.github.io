/**
 * 给正文里的表格套一层 <div class="table-wrap">，
 * 让宽表格在小屏幕上可以横向滚动，而不撑破页面。
 */
export default function rehypeTableWrapper() {
  return (tree) => wrap(tree);
}

function wrap(node) {
  if (!Array.isArray(node.children)) return;

  for (const child of node.children) wrap(child);

  node.children = node.children.map((child) => {
    if (child.type === 'element' && child.tagName === 'table') {
      return {
        type: 'element',
        tagName: 'div',
        properties: { className: ['table-wrap'] },
        children: [child],
      };
    }
    return child;
  });
}

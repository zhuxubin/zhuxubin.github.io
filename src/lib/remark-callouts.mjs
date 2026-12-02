/**
 * 把 Markdown 里的 GitHub 风格提示框语法：
 *
 *   > [!TIP]
 *   > 内容
 *
 * 转换成 <div class="callout callout-tip">…</div>。
 * 支持 tip / warning / success / note / step 五种。
 */
const KINDS = new Set(['tip', 'warning', 'success', 'note', 'step']);
const MARKER = /^\s*\[!(tip|warning|success|note|step)\]\s*/i;

export default function remarkCallouts() {
  return (tree) => {
    walk(tree, (node) => {
      if (node.type !== 'blockquote') return;

      const first = node.children?.[0];
      if (!first || first.type !== 'paragraph') return;

      const firstText = first.children?.[0];
      if (!firstText || firstText.type !== 'text') return;

      const match = MARKER.exec(firstText.value);
      if (!match) return;

      const kind = match[1].toLowerCase();
      if (!KINDS.has(kind)) return;

      firstText.value = firstText.value.slice(match[0].length);
      if (firstText.value === '') first.children.shift();
      if (first.children.length === 0) node.children.shift();

      node.data = {
        ...(node.data ?? {}),
        hName: 'div',
        hProperties: {
          ...(node.data?.hProperties ?? {}),
          className: ['callout', `callout-${kind}`],
        },
      };
    });
  };
}

function walk(node, fn) {
  fn(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) walk(child, fn);
  }
}

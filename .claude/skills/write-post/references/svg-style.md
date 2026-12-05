# 本站配图：手写 SVG

站上每一张插图都是一段手写 SVG，放在 `public/images/<短名>/`，文件名叫 `cover.svg`、
`layers.svg` 这种能说明内容的短名。短名一般就用 slug，也可以用更短的主题词
（`spec-driven-development` 用的就是 `sdd/`）。不要用 AI 生图、不要贴截图，也不要把生成脚本留在仓库里。

## 画布与底板

```svg
<svg xmlns='http://www.w3.org/2000/svg' width='640' height='330' viewBox='0 0 640 330' role='img' aria-label='一句话说清这张图画了什么'>
  <rect width='640' height='330' rx='14' fill='#f5f5f7'/>
  <g font-family='-apple-system, PingFang SC, sans-serif' text-anchor='middle'>
    ...
  </g>
</svg>
```

- 宽度按信息量选：单线流程 640，并排对照 760–880，封面 880。
- 高度装得下内容即可，不要为了整齐拉高留白。
- 底板是圆角 `#f5f5f7`，`rx` 14–16。
- 属性用单引号（和站上现有文件一致），所有文字包在一个 `<g>` 里统一定字体和居中。

## 配色只有这几个

| 角色 | 值 |
| --- | --- |
| 底板 | `#f5f5f7` |
| 卡片 | `#ffffff`，描边 `#e5e5e5` |
| 强调卡片 | `#fff3e0` 填充 + `#ff6f00` 描边（只给每张图的主语用） |
| 次级填充 | `#f0f0f3` |
| 标题文字 | `#1d1d1f` |
| 正文文字 | `#515154` |
| 注释文字 | `#86868b` |
| 更淡的注释 | `#a1a1a6` |
| 箭头 | `#ff6f00`；次要/回退路径 `#86868b` 虚线 |

一张图里强调色只出现一次，多了就等于没有强调。

## 字号

| 用途 | 大小 |
| --- | --- |
| 卡片主标题 | 14（重要节点 16，w700） |
| 卡片副标题 | 10–11，`#86868b` |
| 图内说明 | 11，`#86868b` |
| 页脚总结句 | 11–12 |

中文在 10px 以下会糊，最小 10。每行不超过 22 个汉字，超了就换行或缩短。

## 箭头

```svg
<defs>
  <marker id='arrow' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='6' markerHeight='6' orient='auto-start-reverse'>
    <path d='M 0 0 L 10 5 L 0 10 z' fill='#ff6f00'/>
  </marker>
  <marker id='arrowGray' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='6' markerHeight='6' orient='auto-start-reverse'>
    <path d='M 0 0 L 10 5 L 0 10 z' fill='#86868b'/>
  </marker>
</defs>
```

- 主路径 `stroke-width='2'`，回退/对比路径 `stroke-width='2' stroke-dasharray='6 4'` 并用灰箭头。
- 箭头线旁边写一行 10px 的标签说明这段是什么（`API`、`JSON-RPC`、`按需读取`）。
- 折线用 `<path d='M x y C ...'>` 画弧，不要硬拐直角。

## 无障碍与图注

- `role='img'` 和 `aria-label` 必须有。`aria-label` 是一句完整的话，讲清图里的关系，不是重复标题。
- 正文里引用配图，图后紧跟一行斜体图注：

```markdown
![技能目录被逐层读取：启动时只带描述，命中后才读 SKILL.md 正文](/images/agent-skills/structure.svg)

*图：进上下文的是三层里被需要的那一层，不是整个目录。*
```

- 图注写这张图的结论，不写「如图所示」。

## 改完必须看一眼

```bash
node .claude/skills/write-post/scripts/check-post.mjs src/content/posts/<slug>.md
```

脚本只校验路径存在。文字有没有出框、有没有压线，得自己开浏览器看：

```bash
pnpm dev   # http://localhost:4321/posts/<slug>/
```

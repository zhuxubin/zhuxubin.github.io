---
name: write-post
description: 在本站（低并发宕机）写一篇新文章或修改已有文章时使用。覆盖 frontmatter 字段、文件位置、配图 SVG 规范、术语表和发布前检查。只要任务是"写文章／加一篇／改某篇文章／给文章配图"，就应当先读这个技能。
---

# 在本站写文章

这个站是 Astro 构建的静态站点，文章是 Markdown，放在 `src/content/posts/`。
写文章的全部约束都在这个目录里，不要凭印象写 frontmatter。

## 一、先确认文章叫什么

- 文件名即 slug，决定了详情页地址 `/posts/<slug>/` 和配图目录 `/images/<slug>/`。
- 用 `pnpm new-post "<标题>" <slug>` 生成骨架。它会写好 frontmatter 和时间戳，并默认 `draft: true`。
- 新建后立刻把 `draft: true` 删掉或改成 `false`，除非明确要求先不发布。

## 二、frontmatter 只有五个字段

```yaml
---
title: 文章标题
description: 一两句话说清这篇讲什么、读完能得到什么，会出现在列表页和 RSS
date: 2026-12-06T10:00:00+08:00
tags: [Agent, MCP, LLM]
draft: false
---
```

字段定义在 `src/content.config.ts`，多写字段会被 schema 拒绝，少写 `title`/`description`/`date` 会构建失败。

- `date` 必须是带时区的 ISO 时间，统一用 `+08:00`。
- `tags` 复用已有标签优先：`Agent`、`MCP`、`LLM`、`AI`、`工程实践`、`ERP`、`WMS`、`OMS`、`TMS`。
- 新增标签前先 `grep -h '^tags:' src/content/posts/*.md | sort -u` 看一眼，别为了一篇文章造一个新标签。

## 三、用词服从术语表

根目录 `GLOSSARY.md` 定义了站点的内容模型。写的时候守住这几条：

| 用 | 不用 |
| --- | --- |
| 文章 | 博客、笔记、教程、post |
| 标签 | 分类、category、栏目 |
| 列表页 | 归档页、archive |
| 详情页 | 正文页、文章页 |
| 作者笔名「低并发宕机」 | 昵称、用户名 |

术语表只管站点自己的词汇。文章讲的外部概念（MCP、Skill、Spec）不进术语表。

## 四、结构照抄这个系列

站上的技术文章有一个稳定的骨架，照着写读起来才是一套：

1. **开头一个具体场景**，有人名、有时间、有一句原话，不用「随着……的发展」。
2. **点明这篇解决哪个问题**，必要时和前几篇互相链接（`/posts/<slug>/`）。
3. **先分清楚词**，一张小表格把容易混的概念摆开。
4. **能跑的东西优先**：给命令、给文件、给真实输出，不要只给伪代码。
5. **每张图配一行斜体图注**，写清这张图在说什么，不要写「如图所示」。
6. **结尾讲边界**：什么时候不该用这套东西。

引用外部资料时给出处链接，但不要大段搬运原文。

## 五、配图自己画 SVG

站上所有插图都是手写 SVG，没有位图、没有截图。规范在 `references/svg-style.md`，
动笔画面之前读它——颜色、字号、留白、`aria-label` 和图注的写法都在里面。

## 六、发布前跑检查

```bash
node .claude/skills/write-post/scripts/check-post.mjs src/content/posts/<slug>.md
```

它会检查 frontmatter 字段、日期时区、图片链接是否真实存在、正文里有没有出现禁用词。
有 ERROR 必须修完，WARN 视情况处理。

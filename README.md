# 个人主页

Astro 博客：Markdown 写作，构建时生成静态 HTML，部署到 GitHub Pages（用户站）。

- 站点地址：https://zhuxubin.github.io/
- 内容目录：`src/content/posts/`
- 站点配置：`astro.config.mjs`（`site`）

## 本地开发

需要 Node ≥ 22.23.4（Astro 7 的要求）。本机默认的 Node 版本较低时，可以用 Homebrew 装的版本：

```sh
export PATH="/usr/local/opt/node@24/bin:$PATH"
pnpm install
pnpm dev        # http://localhost:4321/
```

构建与预览：

```sh
pnpm build
pnpm preview
```

## 写文章

在 `src/content/posts/` 下新建 `<slug>.md`，slug 用英文或拼音，文件名即 URL：

```md
---
title: 文章标题
description: 一句话摘要
date: 2026-11-20
tags: [随笔, Astro]
draft: false
---

正文。
```

- `draft: true` 的文章不会生成页面、不出现在列表、不进 RSS。
- 图片放 `public/images/<slug>/`，正文用 `/images/<slug>/xxx.png` 引用（站点在根路径，构建时原样输出）。
- 提示框语法：

```md
> [!TIP]
> 提示内容。
```

支持 `TIP` / `WARNING` / `SUCCESS` / `NOTE` / `STEP` 五种。

## 站点信息与关于我

- 站名、署名、简介、GitHub 链接：`src/lib/site.ts`。`author` 会出现在页头品牌、首页大标题、页脚版权。
- 邮箱与微信：填 `site.ts` 里的 `email` / `wechat` 后，页脚出现邮箱链接，「关于我」页的标题下以纯文本显示邮箱与微信号；留空则不显示。
- 「关于我」正文：`src/content/pages/about.md`，frontmatter 的 `role` 是标题下的一句话定位，`availability` 是联系方式下方的一行状态声明（如「目前开放远程开发机会」），留空则不显示。
- 「项目」页数据：`src/lib/projects.ts`，封面截图放 `public/images/projects/`（卡片里按 16:9 裁切，点击看大图）；导航项在 `src/components/SiteHeader.astro`，页面是 `src/pages/projects.astro`。

## 部署

1. 在 GitHub 上创建仓库 `zhuxubin.github.io`（用户站，仓库名必须与账号名一致；不要勾选初始化 README）。
2. 本地执行 `git remote add origin git@github.com:zhuxubin/zhuxubin.github.io.git` 后推送 `main`。
3. 仓库 Settings → Pages → Source 选 **GitHub Actions**。
4. 之后每次推送 `main`，`.github/workflows/deploy.yml` 会自动构建并发布。

## 结构

```
src/
├── content/posts/     文章
├── content/pages/     固定页面正文（关于我）
├── content.config.ts  frontmatter 字段定义
├── components/        卡片、分页、目录、页头页脚
├── layouts/           页面骨架
├── lib/               排序、标签、URL、Markdown 插件、站点文案、项目数据
├── pages/             首页 / 列表 / 详情 / 标签 / 项目 / 关于我 / 404 / RSS
└── styles/global.css  全部样式
```

#!/usr/bin/env node
/**
 * 新建一篇文章：生成 frontmatter 模板，并自动填入当前 Asia/Shanghai 时间。
 *
 * 用法:
 *   pnpm new-post <文章标题> [slug]
 *
 * - slug 可选：纯 ASCII 标题会自动转 kebab-case；含中文等非 ASCII 时用时间戳兜底，建议手动重命名。
 * - 目标文件已存在则报错退出，绝不覆盖旧文章。
 * - 新建文章默认 draft: true，写完后删掉该行或改为 false 即可发布。
 */
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const POSTS_DIR = join(__dirname, '..', 'src', 'content', 'posts');
const SITE_TIME_ZONE = 'Asia/Shanghai';

/** 取指定时区的当前时间各字段（确定性，与运行环境时区无关）。 */
function shanghaiParts() {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: SITE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  return Object.fromEntries(fmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
}

/** ASCII 标题转 kebab-case；含非 ASCII 或结果为空时返回 null。 */
function slugify(text) {
  if (/[\u4e00-\u9fff]/.test(text)) return null;
  const s = text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || null;
}

const title = process.argv[2];
if (!title) {
  console.error('用法: pnpm new-post <文章标题> [slug]');
  process.exit(1);
}

const p = shanghaiParts();
const isoDate = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+08:00`;

let slug = process.argv[3] || slugify(title);
if (!slug) {
  const stamp = `${p.year}${p.month}${p.day}-${p.hour}${p.minute}`;
  slug = `post-${stamp}`;
  console.warn(`提示: 标题含非 ASCII 字符，已用 "${slug}" 作为文件名，建议创建后手动重命名为有意义的 slug。`);
}

const file = join(POSTS_DIR, `${slug}.md`);
if (existsSync(file)) {
  console.error(`文件已存在，不覆盖: src/content/posts/${slug}.md`);
  process.exit(1);
}

mkdirSync(POSTS_DIR, { recursive: true });
writeFileSync(
  file,
  `---
title: ${title}
description: 
date: ${isoDate}
tags: []
draft: true
---

`,
  'utf8',
);

console.log(`已创建: src/content/posts/${slug}.md`);
console.log(`  date: ${isoDate} (${SITE_TIME_ZONE})`);
console.log(`  提示: 默认 draft: true，写完后改为 false 或删除该行即可发布。`);

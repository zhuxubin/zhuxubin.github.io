#!/usr/bin/env node
/**
 * 文章发布前检查。
 *
 * 用法:
 *   node .claude/skills/write-post/scripts/check-post.mjs src/content/posts/<slug>.md
 *
 * 只检查「文件里能查出来的东西」：frontmatter 字段、日期时区、图片链接、术语用词。
 * 文笔、配图排版它管不了，得自己开浏览器看。
 *
 * 退出码：有 ERROR 为 1，只有 WARN 或全通过为 0。
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../..');
const PUBLIC_DIR = join(ROOT, 'public');

const ALLOWED_FIELDS = new Set(['title', 'description', 'date', 'tags', 'draft']);
const REQUIRED_FIELDS = ['title', 'description', 'date'];

/** 术语表里带 _Avoid_ 的词，出现在正文里就提示改。 */
const BANNED_TERMS = [
  ['博客', '文章'],
  ['分类', '标签'],
  ['归档页', '列表页'],
  ['正文页', '详情页'],
];

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const target = process.argv[2];
if (!target) {
  console.error('用法: node check-post.mjs src/content/posts/<slug>.md');
  process.exit(1);
}
const file = resolve(process.cwd(), target);
if (!existsSync(file)) {
  console.error(`找不到文件: ${file}`);
  process.exit(1);
}
if (statSync(file).isDirectory()) {
  console.error(`这是个目录，不是文章: ${file}`);
  process.exit(1);
}

const raw = readFileSync(file, 'utf8');
const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
if (!frontmatter) {
  err('缺少 frontmatter，文件必须以 --- 开头，紧跟字段，再用 --- 结束');
  report();
}

const yaml = frontmatter[1];
const body = raw.slice(frontmatter[0].length);

/* ---------- frontmatter ---------- */

/** 只解析本站用到的形状：key: value、key: [a, b]、以及 > 折行。 */
function parseFields(text) {
  const fields = new Map();
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) {
      current = kv[1];
      fields.set(current, kv[2]);
    } else if (current && line.trim()) {
      fields.set(current, `${fields.get(current)} ${line.trim()}`.trim());
    }
  }
  return fields;
}

const fields = parseFields(yaml);

for (const name of fields.keys()) {
  if (!ALLOWED_FIELDS.has(name)) {
    err(`未知字段 "${name}"：schema 只接受 ${[...ALLOWED_FIELDS].join(' / ')}，多写会构建失败`);
  }
}
for (const name of REQUIRED_FIELDS) {
  const value = fields.get(name);
  if (!value) err(`缺少必填字段 "${name}"`);
}

const title = fields.get('title') ?? '';
if (title && title.length > 40) warn(`标题 ${title.length} 字，列表页可能折行，建议 30 字以内`);

const description = fields.get('description') ?? '';
if (description && (description.length < 20 || description.length > 120)) {
  warn(`description ${description.length} 字，建议 20–120 字（它同时出现在列表页和 RSS）`);
}

const date = fields.get('date') ?? '';
if (date && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/.test(date)) {
  err(`date "${date}" 不是带时区的 ISO 时间，应形如 2026-12-06T10:00:00+08:00`);
}
if (date && !date.endsWith('+08:00')) {
  warn(`date 用的不是 +08:00，站上统一东八区`);
}

const tags = fields.get('tags') ?? '';
if (tags) {
  if (!/^\[.*\]$/.test(tags)) err(`tags 要写成 [A, B] 数组形式，现在写的是 ${tags}`);
  else if (tags === '[]') warn('tags 为空，文章不会出现在任何标签页');
}

const draft = (fields.get('draft') ?? '').trim();
if (draft && draft !== 'true' && draft !== 'false') {
  err(`draft 只能是 true 或 false，现在是 "${draft}"`);
}
if (draft === 'true') warn('draft: true，构建时这篇不会生成详情页、不进 RSS');

/* ---------- 图片 ---------- */

const images = [...body.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]);
for (const href of images) {
  if (/^https?:\/\//.test(href)) continue;
  const path = href.startsWith('/') ? join(PUBLIC_DIR, href) : join(dirname(file), href);
  if (!existsSync(path)) err(`图片不存在: ${href}`);
}
if (images.length === 0) warn('正文没有配图，技术文章通常至少一张');

/* ---------- 正文 ---------- */

if (!/^##\s/m.test(body)) warn('正文没有二级标题，文章会没有目录');
if (body.split(/\r?\n/).length < 40) warn(`正文只有 ${body.split(/\r?\n/).length} 行，是不是还没写完`);

/**
 * 查术语只在「用」的地方查，不在「提到」的地方查：
 * 代码块里的、引号里的（「博客」、`博客`、"博客"）都是被引用的词，不算用错。
 */
const prose = body
  .replace(/```[\s\S]*?```/g, '')
  .replace(/「[^」]*」/g, '')
  .replace(/`[^`]*`/g, '')
  .replace(/"[^"]*"/g, '');

for (const [bad, good] of BANNED_TERMS) {
  const hit = prose.match(new RegExp(bad, 'g'));
  if (hit) warn(`正文出现「${bad}」${hit.length} 次，术语表建议用「${good}」`);
}

/* ---------- 输出 ---------- */

report();

function report() {
  const name = target ?? '(未知文件)';
  if (errors.length === 0 && warnings.length === 0) {
    console.log(`✓ ${name} 检查通过`);
    process.exit(0);
  }
  for (const m of errors) console.log(`✗ ERROR ${m}`);
  for (const m of warnings) console.log(`! WARN  ${m}`);
  console.log(`\n${errors.length} 个错误，${warnings.length} 个提醒`);
  process.exit(errors.length > 0 ? 1 : 0);
}

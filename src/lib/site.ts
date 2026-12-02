/** 站点文案与链接：改名字、简介、社交链接只需要动这里。 */
export const site = {
  title: '低并发宕机 · 写点东西的地方',
  author: '低并发宕机',
  description: '写点东西的地方。',
  intro:
    '写点东西的地方。这里放我关于开发、工具和日常的记录，用 Markdown 写作，构建时生成静态页面。',
  github: 'https://github.com/zhuxubin',
  email: 'zhuxubin0211@gmail.com',
  wechat: 'zhuxubin0211',
};

/** 公开联系方式：留空的渠道自动隐藏，页脚与「关于我」页共用这一份。 */
export const contactLinks = [
  { label: '邮箱', href: site.email ? `mailto:${site.email}` : '' },
  { label: 'GitHub', href: site.github },
].filter((link) => link.href);

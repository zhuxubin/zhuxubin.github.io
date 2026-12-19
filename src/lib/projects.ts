/** 个人项目数据：项目页从这里渲染，增删项目只改这个文件。 */
export interface Project {
  /** 项目名 */
  name: string;
  /** 一句话定位 */
  tagline: string;
  /** 要点，3 条左右 */
  highlights: string[];
  /** 技术栈标签 */
  stack: string[];
  /** GitHub 仓库地址 */
  repo: string;
  /** 封面截图，文件放在 public/images/projects/ 下 */
  cover: string;
  coverAlt: string;
  /** 可选的次要链接（如 Releases 下载） */
  extraLink?: { label: string; href: string };
}

export const projects: Project[] = [
  {
    name: 'Markdown Viewer',
    tagline: '桌面端的本地 Markdown 阅读与编辑器，为图表密集的技术文档准备。',
    highlights: [
      '多文件列表与悬浮大纲，Mermaid 图表、暗色模式下也有稳定的阅读体验。',
      'Read / Edit 两种模式，编辑时左侧源码、右侧实时预览，双栏同步滚动。',
      '支持 macOS（Intel 与 Apple Silicon）和 Windows，MIT 协议开源。',
    ],
    stack: ['Go', 'Vue 3', 'TypeScript', 'Vite'],
    repo: 'https://github.com/zhuxubin/markdown',
    cover: '/images/projects/markdown-viewer.png',
    coverAlt: 'Markdown Viewer 暗色阅读界面，正文是一篇 Markdown 语法说明',
    extraLink: {
      label: '下载 Releases',
      href: 'https://github.com/zhuxubin/markdown/releases',
    },
  },
  {
    name: '进销存 + AI Agent',
    tagline: '面向宠物用品店的进销存系统，内置能用自然语言查数、建单的 AI 助手。',
    highlights: [
      '采购、销售、库存盘点、报表全流程，单据审核时在同一事务内更新库存与流水。',
      '基于 LangGraph 的对话式代理，65 个业务工具，写操作暂停并等人工确认后执行。',
      'RBAC 权限贯穿界面、接口与 Agent，SSE 流式输出，Langfuse 记录每轮调用链。',
    ],
    stack: ['Python', 'FastAPI', 'MySQL', 'React', 'TypeScript', 'LangGraph'],
    repo: 'https://github.com/zhuxubin/jxc',
    cover: '/images/projects/jxc.png',
    coverAlt: '进销存系统的供应商管理列表，右侧是 AI 智能助手对话面板',
  },
  {
    name: '轻练 + AI 教练',
    tagline: '中文移动端 H5 健身训练应用，从挑动作、排计划到逐组训练，内置能出计划草稿和训练复盘的 AI 教练。',
    highlights: [
      '动作库筛选与中文搜索、计划编排、逐组训练与记录统计形成闭环，支持组间休息倒计时与语音播报。',
      'AI 教练通过工具调用检索动作库，用自然语言生成可逐项调整、确认后生效的计划草稿。',
      '训练结束自动生成复盘，写操作与长期偏好均需用户确认，SSE 流式输出，模型不可用时平滑降级。',
    ],
    stack: ['Next.js', 'React', 'TypeScript', 'PostgreSQL', 'Drizzle ORM', 'AI Coach'],
    repo: 'https://github.com/zhuxubin/fitness',
    cover: '/images/projects/qinglian.png',
    coverAlt: '轻练首页、动作库、训练记录与我的页面四屏展示',
  },
];

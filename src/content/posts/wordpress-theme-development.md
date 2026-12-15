---
title: 从零写一个 WordPress 区块主题：theme.json、模板与钩子实战
description: 接着上一篇的咖啡馆，动手写一个叫 cafe 的区块主题：从两个文件能启用开始，依次加上 theme.json 设计规范、页头页脚、按模板层级补齐的模板、区块样板、functions.php 里的区块样式与区块绑定、夜间风格变体，最后用 Theme Check 检查并打包。全部代码在 WordPress 7.2 上跑过。
date: 2026-12-15T22:00:00+08:00
tags: [WordPress, PHP, 建站]
draft: false
---

## 从哪里接着讲

[上一篇](/posts/wordpress-basics/)讲了 WordPress 的几个基本概念：核心、主题、插件、钩子，以及它们各管什么。结尾留了一个问题：老板想改页脚，侄子该怎么改，才不会在升级时被覆盖？答案是**把改动放在自己维护的那一层**。

这一篇，侄子决定干脆自己写一个主题。需求还是那家咖啡馆的：

- 首页：一张大图、一句招呼、一个「看看菜单」的按钮，下面列出最近三篇「店里的事」；
- 「店里的事」：普通的文章列表和文章页；
- 菜单页 `/menu/`：每个菜品一张卡片，三列排开，显示图片、名字和价格；
- 页脚：营业时间和地址；
- 晚上想换一套深色配色。

会用 WordPress 7.2 的默认方式写一个**区块主题**，主题名叫 `cafe`。上一篇用经典主题讲过原理，这一篇不再重复，只在关键处说明「经典主题里这一步对应什么」。

文中所有代码都在 WordPress 7.2、PHP 8.3 上实际跑过：每个模板对应的页面都渲染正确，风格变体能切换，Theme Check 也通过了。

![一个区块主题的四块拼图](/images/wordpress-theme-development/theme-anatomy.svg)

*图：theme.json 管规范，templates 和 parts 管版式，patterns 是现成的区块组合，functions.php 处理剩下的事。*

## 准备本地环境

写主题需要一个能随时刷新的 WordPress。最省事的是 **WordPress Playground** 的命令行工具：它把 PHP 编译成了 WebAssembly，用 SQLite 代替 MySQL，一条命令就能起一个完整的 WordPress，不需要装 PHP、MySQL 或 Docker，只要有 Node.js。

先建好目录：

```text
wp-cafe/
├── cafe/          # 主题
└── cafe-menu/     # 插件（第 4 步会用到）
```

在 `wp-cafe/` 下运行：

```bash
npx @wp-playground/cli@latest server \
  --mount=./cafe:/wordpress/wp-content/themes/cafe \
  --mount=./cafe-menu:/wordpress/wp-content/plugins/cafe-menu \
  --login
```

`--mount` 把本地目录挂进虚拟的 WordPress，改了文件刷新浏览器就能看到；`--login` 自动以管理员身份登录。启动后终端会打印地址，默认是 `http://127.0.0.1:9400`。

两点说明：

- `server` 模式默认**不保存数据**，每次重启都是一个全新的站点。主题文件在本地，不会丢，但后台里建的文章、做的设置会丢。想保留数据就用 `start` 模式（在主题目录下运行 `npx @wp-playground/cli@latest start`，它会自动识别并挂载当前目录）。
- 如果团队已经在用 Docker，官方的 `wp-env` 也是一个选择，它跑的是真实的 MySQL，更接近线上环境。

## 第 1 步：两个文件，一个能启用的主题

区块主题最少需要两个文件：

```text
cafe/
├── style.css
└── templates/
    └── index.html
```

`style.css` 的头部注释是主题的「身份证」：

```css
/*
Theme Name: Cafe
Description: 街角咖啡馆的区块主题。
Author: 低并发宕机
Version: 1.0.0
Requires at least: 6.8
Tested up to: 7.2
Requires PHP: 7.4
License: GNU General Public License v2 or later
License URI: http://www.gnu.org/licenses/gpl-2.0.html
Text Domain: cafe
*/
```

`Text Domain` 用于翻译，必须和主题目录名一致。注意这个 `style.css` 里**一行 CSS 都没有**。区块主题的样式主要写在 `theme.json` 里，后面会讲到。

`templates/index.html` 先写一个最简单的版本：

```html
<!-- wp:query {"query":{"inherit":true}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-title {"isLink":true} /-->
<!-- /wp:post-template --></div>
<!-- /wp:query -->
```

这就是**区块标记**（block markup）：HTML 注释 `<!-- wp:xxx -->` 标出区块的边界，注释里的 JSON 是区块的属性。上一篇说过，文章正文就是这样存进数据库的。区块主题的模板用的是同一种格式。

WordPress 判断一个主题是不是区块主题，看的就是有没有 `templates/index.html`。到后台「外观 → 主题」启用 Cafe，前台就能看到一列文章标题。

`index.html` 是模板层级的最后一站：其他模板都找不到时，就用它。

### 模板怎么写，不用手敲

上面那段区块标记手写容易出错。实际工作中通常这样做：**在编辑器里拼好，再把代码复制出来。**

1. 后台进入「外观 → 编辑器」，打开要改的模板；
2. 用鼠标拖拽区块，调好属性；
3. 右上角菜单选「代码编辑器」，复制区块标记，粘贴到主题文件里。

后面所有模板都可以这样做。文章里贴的代码是整理过的版本，方便阅读。

还有一个官方插件 **Create Block Theme**，能把编辑器里的改动直接写回主题文件，也能一键导出整个主题。做主题时可以装上。

## 第 2 步：theme.json，先定设计规范

在拼模板之前，先定下整站的设计规范：用哪几种颜色、什么字体、字号分几档、内容区多宽。这些都写在 `theme.json` 里。

```json
{
	"$schema": "https://schemas.wp.org/trunk/theme.json",
	"version": 3,
	"settings": {
		"appearanceTools": true,
		"useRootPaddingAwareAlignments": true,
		"color": {
			"defaultPalette": false,
			"defaultGradients": false,
			"palette": [
				{ "slug": "base",     "color": "#fffaf2", "name": "奶油底" },
				{ "slug": "contrast", "color": "#2b1d14", "name": "深焙" },
				{ "slug": "accent",   "color": "#a0522d", "name": "焦糖" },
				{ "slug": "muted",    "color": "#f1e6d6", "name": "拿铁" }
			]
		},
		"layout": {
			"contentSize": "680px",
			"wideSize": "1120px"
		},
		"spacing": {
			"defaultSpacingSizes": false,
			"spacingSizes": [
				{ "slug": "20", "size": "0.5rem", "name": "小" },
				{ "slug": "40", "size": "1rem",   "name": "中" },
				{ "slug": "60", "size": "2rem",   "name": "大" },
				{ "slug": "80", "size": "4rem",   "name": "特大" }
			]
		},
		"typography": {
			"defaultFontSizes": false,
			"fluid": true,
			"fontFamilies": [
				{
					"slug": "body",
					"name": "正文",
					"fontFamily": "-apple-system, BlinkMacSystemFont, \"PingFang SC\", \"Microsoft YaHei\", sans-serif"
				},
				{
					"slug": "heading",
					"name": "标题",
					"fontFamily": "Georgia, \"Songti SC\", \"SimSun\", serif"
				}
			],
			"fontSizes": [
				{ "slug": "small",   "size": "0.875rem",  "name": "小" },
				{ "slug": "medium",  "size": "1.0625rem", "name": "中" },
				{ "slug": "large",   "size": "1.5rem",    "name": "大",   "fluid": { "min": "1.25rem", "max": "1.5rem" } },
				{ "slug": "x-large", "size": "2.5rem",    "name": "特大", "fluid": { "min": "1.75rem", "max": "2.5rem" } }
			]
		}
	}
}
```

`theme.json` 分两大块，`settings` 和 `styles`。上面是 `settings`，它决定的是**编辑器里有哪些选项可用**：

- **`palette`**：站长在编辑器取色器里只能看到这四个颜色。`defaultPalette: false` 关掉 WordPress 自带的那套默认颜色，否则取色器里会混进一堆和咖啡馆不搭的颜色。
- **`layout`**：`contentSize` 是正文宽度，`wideSize` 是「宽幅」对齐时的宽度。区块的「宽幅」「全宽」对齐按钮就是根据这两个值计算的。
- **`spacingSizes` / `fontSizes`**：间距和字号各分几档，编辑器里以滑块或下拉框的形式出现。
- **`fluid`**：开启后，字号会根据屏幕宽度在 `min` 和 `max` 之间平滑缩放。不用自己写媒体查询，WordPress 会把它编译成 `clamp()`。
- **`appearanceTools`**：一个总开关，打开边框、圆角、行高、外边距等一系列编辑器控件。

每个预设都会被编译成一个 CSS 变量，格式固定为 `--wp--preset--{类型}--{slug}`。比如 `--wp--preset--color--accent`、`--wp--preset--font-size--large`。在 `theme.json` 里引用它们，可以用简写 `var:preset|color|accent`。

### styles：给默认值

`settings` 定义有哪些选项可用，`styles` 定义**默认用哪一个**。接着在同一个文件里加上 `styles`：

```json
"styles": {
	"color": {
		"background": "var:preset|color|base",
		"text": "var:preset|color|contrast"
	},
	"typography": {
		"fontFamily": "var:preset|font-family|body",
		"fontSize": "var:preset|font-size|medium",
		"lineHeight": "1.75"
	},
	"spacing": {
		"blockGap": "var:preset|spacing|40",
		"padding": { "left": "var:preset|spacing|40", "right": "var:preset|spacing|40" }
	},
	"elements": {
		"heading": {
			"typography": {
				"fontFamily": "var:preset|font-family|heading",
				"fontWeight": "600",
				"lineHeight": "1.3"
			}
		},
		"link": {
			"color": { "text": "var:preset|color|accent" },
			":hover": { "typography": { "textDecoration": "none" } }
		},
		"button": {
			"color": { "background": "var:preset|color|accent", "text": "var:preset|color|base" },
			"border": { "radius": "999px" },
			":hover": { "color": { "background": "var:preset|color|contrast" } }
		}
	},
	"blocks": {
		"core/site-title": {
			"typography": {
				"fontFamily": "var:preset|font-family|heading",
				"fontSize": "var:preset|font-size|large"
			},
			"elements": {
				"link": { "color": { "text": "var:preset|color|contrast" } }
			}
		},
		"core/post-date": {
			"color": { "text": "#7a6656" },
			"typography": { "fontSize": "var:preset|font-size|small" }
		}
	}
}
```

`styles` 分三层，越往下越具体：

- **顶层**：整站的背景色、文字颜色、字体、行高。
- **`elements`**：所有区块共用的元素，比如标题、链接、按钮。按钮在这里设成胶囊形的焦糖色，全站所有按钮区块就都是这个样子。
- **`blocks`**：针对某一种区块。这里让站点标题用衬线字体，文章日期用小号灰色字。

**这些 CSS 都不用自己写。**WordPress 会根据 `theme.json` 生成样式，并且只输出页面上实际用到的区块的样式。经典主题时代，这些都要在 `style.css` 里一条条手写。

刷新前台，背景已经变成奶油色，标题换成了衬线字体。

### 三层样式，谁覆盖谁

全局样式不只来自主题。WordPress 会按顺序合并三层：

![全局样式的三层合并](/images/wordpress-theme-development/layers.svg)

*图：后一层覆盖前一层。*

1. **核心默认值**：WordPress 自带的 `wp-includes/theme.json`；
2. **主题**：你写的 `cafe/theme.json`；
3. **用户**：站长在「外观 → 编辑器 → 样式」里做的修改，存在数据库里（`wp_global_styles` 类型的 post）。

第三层是上一篇那个问题的终极答案：站长在编辑器里把页脚字号调大，改动存在数据库里，主题升级只替换文件，**不会冲掉站长的修改**。

## 第 3 步：页头和页脚

几乎每个页面都有页头和页脚。和经典主题的 `header.php`、`footer.php` 一样，区块主题把它们放在 `parts/` 目录下，叫**模板片段**（template part）。

`parts/header.html`：

```html
<!-- wp:group {"align":"full","style":{"spacing":{"padding":{"top":"var:preset|spacing|40","bottom":"var:preset|spacing|40"}}},"layout":{"type":"constrained","contentSize":"1120px"}} -->
<div class="wp-block-group alignfull" style="padding-top:var(--wp--preset--spacing--40);padding-bottom:var(--wp--preset--spacing--40)"><!-- wp:group {"layout":{"type":"flex","justifyContent":"space-between","flexWrap":"wrap"}} -->
<div class="wp-block-group"><!-- wp:site-title {"level":0} /-->

<!-- wp:navigation {"overlayMenu":"mobile","layout":{"type":"flex","justifyContent":"right"}} /--></div>
<!-- /wp:group --></div>
<!-- /wp:group -->
```

一个全宽的「组」区块里放一个横向排列的组：左边是站点标题，右边是导航。

- `site-title` 区块显示后台设置的站点名，`level: 0` 表示不用 `<h1>` 标签包裹。首页的 `<h1>` 留给大图里的那句招呼。
- `navigation` 区块是**导航**。这里没有写死任何链接：站长第一次打开编辑器时，它会自动列出已有的页面，之后可以在编辑器里自由增删。`overlayMenu: mobile` 表示在手机上折叠成汉堡菜单。

`parts/footer.html`：

```html
<!-- wp:group {"align":"full","backgroundColor":"muted","style":{"spacing":{"padding":{"top":"var:preset|spacing|60","bottom":"var:preset|spacing|60"},"margin":{"top":"var:preset|spacing|80"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group alignfull has-muted-background-color has-background" style="margin-top:var(--wp--preset--spacing--80);padding-top:var(--wp--preset--spacing--60);padding-bottom:var(--wp--preset--spacing--60)"><!-- wp:pattern {"slug":"cafe/opening-hours"} /-->

<!-- wp:paragraph {"fontSize":"small"} -->
<p class="has-small-font-size">© 街角咖啡馆</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->
```

`backgroundColor: muted` 引用的是调色板里的「拿铁」色。中间的 `cafe/opening-hours` 是一个区块样板，第 5 步再写。

然后在 `theme.json` 的顶层声明这两个片段：

```json
"templateParts": [
	{ "name": "header", "title": "页头", "area": "header" },
	{ "name": "footer", "title": "页脚", "area": "footer" }
]
```

`area` 告诉编辑器这是「页头」还是「页脚」区域。编辑器会据此分组显示，渲染时外层标签也会用对应的 `<header>` 或 `<footer>`。

最后把 `index.html` 补完整，引用这两个片段，再加上分页和空结果提示：

```html
<!-- wp:template-part {"slug":"header","area":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:query {"queryId":1,"query":{"inherit":true,"perPage":10}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-title {"isLink":true} /-->

<!-- wp:post-date /-->

<!-- wp:post-excerpt /-->
<!-- /wp:post-template -->

<!-- wp:query-pagination {"layout":{"type":"flex","justifyContent":"space-between"}} -->
<!-- wp:query-pagination-previous /-->

<!-- wp:query-pagination-next /-->
<!-- /wp:query-pagination -->

<!-- wp:query-no-results -->
<!-- wp:paragraph -->
<p>这里还什么都没有。</p>
<!-- /wp:paragraph -->
<!-- /wp:query-no-results --></div>
<!-- /wp:query --></main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","area":"footer","tagName":"footer"} /-->
```

这里有两个关键点：

- **`query` 区块**就是区块版的 The Loop。`post-template` 里的内容会对每条结果重复一遍，`post-title`、`post-date`、`post-excerpt` 自动取当前这条的数据。
- **`"inherit": true`** 表示「用 WordPress 根据 URL 已经查好的结果」。上一篇讲过，选模板之前 WordPress 就已经知道这个 URL 要显示什么了：首页显示最新文章，搜索页显示搜索结果，分类页显示该分类的文章。`inherit` 让同一个 `index.html` 能适用于所有这些场景。

`layout: constrained` 让组里的内容受 `contentSize`（680px）约束、居中显示；其中设了 `align: wide` 或 `full` 的区块，可以突破到 1120px 或整个屏幕宽。

## 第 4 步：按模板层级补齐模板

现在所有页面都用 `index.html`。接下来按模板层级，给需要不同版式的页面加上专门的模板。规则和上一篇讲的完全一样，只是文件从 `.php` 变成了 `templates/` 下的 `.html`。

| 文件 | 用于 | 和 index 的区别 |
| --- | --- | --- |
| `single.html` | 单篇文章 | 大标题、特色图、正文、标签 |
| `page.html` | 页面 | 只有标题和正文 |
| `front-page.html` | 首页 | 大图 + 最近三篇文章 |
| `archive-dish.html` | 菜单 `/menu/` | 三列卡片网格，带价格 |
| `404.html` | 找不到 | 提示和搜索框 |

### single 和 page

`templates/single.html`：

```html
<!-- wp:template-part {"slug":"header","area":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:post-title {"level":1} /-->

<!-- wp:post-date /-->

<!-- wp:post-featured-image {"align":"wide"} /-->

<!-- wp:post-content {"layout":{"type":"constrained"}} /-->

<!-- wp:post-terms {"term":"post_tag","prefix":"标签："} /--></main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","area":"footer","tagName":"footer"} /-->
```

单篇页面不需要 `query` 区块，`post-title`、`post-content` 这些区块直接取当前这篇的内容。`post-content` 就是站长在编辑器里写的正文。

`page.html` 是它的精简版，去掉了日期、特色图和标签：

```html
<!-- wp:template-part {"slug":"header","area":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:post-title {"level":1} /-->

<!-- wp:post-content {"layout":{"type":"constrained"}} /--></main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","area":"footer","tagName":"footer"} /-->
```

### 404

`templates/404.html`：

```html
<!-- wp:template-part {"slug":"header","area":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:heading {"level":1} -->
<h1 class="wp-block-heading">这一杯，我们没找到</h1>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p>页面可能已经下架了。回<a href="/">首页</a>看看，或者搜一下：</p>
<!-- /wp:paragraph -->

<!-- wp:search {"label":"搜索","showLabel":false,"buttonText":"搜索"} /--></main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","area":"footer","tagName":"footer"} /-->
```

### 菜单页：主题和插件各出一半

菜单页最能体现上一篇讲的分工：**「菜品」类型属于插件，菜单页长什么样属于主题。**

先写插件。`cafe-menu/cafe-menu.php`：

```php
<?php
/**
 * Plugin Name: Cafe Menu
 * Description: 注册「菜品」文章类型和「价格」字段。
 * Version: 1.0
 * Requires at least: 6.8
 * Requires PHP: 7.4
 */

add_action( 'init', function () {
	register_post_type( 'dish', array(
		'label'        => '菜品',
		'public'       => true,
		'has_archive'  => 'menu',              // 列表页地址是 /menu/
		'rewrite'      => array( 'slug' => 'menu' ),
		'menu_icon'    => 'dashicons-coffee',
		'show_in_rest' => true,
		'supports'     => array( 'title', 'editor', 'thumbnail', 'custom-fields' ),
	) );

	register_post_meta( 'dish', 'price', array(
		'type'         => 'string',
		'single'       => true,
		'show_in_rest' => true,                // 区块绑定要求字段对 REST 可见
	) );
} );
```

比上一篇多了两处：

- `has_archive` 和 `rewrite` 都设为 `menu`，所以列表页是 `/menu/`，单个菜品是 `/menu/拿铁/`。
- `register_post_meta` 正式**注册**了 `price` 字段，并声明它对 REST API 可见。区块编辑器通过 REST 读写数据，没注册的字段它看不到。`supports` 里加上 `custom-fields`，是为了让编辑器的侧栏能编辑这个字段。

启用插件，后台左侧多出一个咖啡杯图标的「菜品」菜单。新建两个菜品：耶加雪菲手冲，价格 32；拿铁，暂时不填价格。

然后是主题这一半。根据模板层级，`/menu/` 这个菜品列表页会依次找 `archive-dish` → `archive` → `index`。主题提供 `templates/archive-dish.html`：

```html
<!-- wp:template-part {"slug":"header","area":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","layout":{"type":"constrained","contentSize":"1120px"}} -->
<main class="wp-block-group"><!-- wp:heading {"level":1} -->
<h1 class="wp-block-heading">菜单</h1>
<!-- /wp:heading -->

<!-- wp:query {"queryId":2,"query":{"inherit":true,"perPage":24}} -->
<div class="wp-block-query"><!-- wp:post-template {"layout":{"type":"grid","columnCount":3}} -->
<!-- wp:group {"className":"is-style-cafe-card","layout":{"type":"constrained"}} -->
<div class="wp-block-group is-style-cafe-card"><!-- wp:post-featured-image {"aspectRatio":"4/3"} /-->

<!-- wp:post-title {"level":2,"fontSize":"large"} /-->

<!-- wp:paragraph {"metadata":{"bindings":{"content":{"source":"cafe/price"}}},"textColor":"accent"} -->
<p class="has-accent-color has-text-color"></p>
<!-- /wp:paragraph -->

<!-- wp:post-excerpt {"fontSize":"small"} /--></div>
<!-- /wp:group -->
<!-- /wp:post-template --></div>
<!-- /wp:query --></main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","area":"footer","tagName":"footer"} /-->
```

和 `index.html` 相比，有三处不同：

- **`post-template` 用了 `grid` 布局**，三列排开，屏幕窄了会自动换行。
- 每张卡片是一个带 `is-style-cafe-card` 样式的组。这个样式在第 6 步注册。
- 价格那一行是一个**空段落**，内容通过 `metadata.bindings` 绑定到数据源 `cafe/price`。这叫**区块绑定**（Block Bindings），同样在第 6 步实现。

![菜单页的分工](/images/wordpress-theme-development/menu-binding.svg)

*图：插件决定「有什么」，主题决定「长什么样」，区块绑定把两边连起来。*

到这里，访问 `/menu/` 就能看到三列菜品卡片了（价格要等第 6 步才会显示）。如果这时停用 Cafe 主题、换成别的主题，菜品和价格数据都还在，只是换了一套样子。这正是上一篇说的「换掉主题之后，它还应该在吗」。

一个小细节：`archive-dish` 不在 WordPress 的标准模板类型里，编辑页面时，「模板」下拉框里会出现它。这是核心的正常行为，不用理会。

### 首页

`templates/front-page.html`：

```html
<!-- wp:template-part {"slug":"header","area":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:pattern {"slug":"cafe/hero"} /-->

<!-- wp:heading -->
<h2 class="wp-block-heading">店里的事</h2>
<!-- /wp:heading -->

<!-- wp:query {"queryId":3,"query":{"postType":"post","perPage":3,"inherit":false}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-title {"isLink":true,"fontSize":"large"} /-->

<!-- wp:post-date /-->
<!-- /wp:post-template --></div>
<!-- /wp:query --></main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","area":"footer","tagName":"footer"} /-->
```

这次 `query` 用了 `"inherit": false`，**自己指定查询条件**：最新的 3 篇文章（`postType: post`）。和 `index.html` 里「继承 URL 的查询」正好相反。

`front-page` 在模板层级里优先级最高：只要它存在，首页就用它，不管后台「设置 → 阅读」里选的是显示最新文章还是某个静态页面。

### 一个可选的页面模板

除了按层级自动匹配，还可以提供让站长**手动选择**的模板。比如做一个宽版页面，给「关于我们」放大图用。`templates/page-wide.html`：

```html
<!-- wp:template-part {"slug":"header","area":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","layout":{"type":"constrained","contentSize":"1120px"}} -->
<main class="wp-block-group"><!-- wp:post-content {"layout":{"type":"constrained","contentSize":"1120px"}} /--></main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","area":"footer","tagName":"footer"} /-->
```

再在 `theme.json` 顶层登记一下：

```json
"customTemplates": [
	{ "name": "page-wide", "title": "宽版页面", "postTypes": [ "page" ] }
]
```

这样编辑页面时，侧栏的「模板」下拉框里就会出现「宽版页面」。这对应经典主题里在 PHP 文件头写 `Template Name:` 注释的做法。

## 第 5 步：区块样板

首页大图和页脚的营业时间，前面都用 `<!-- wp:pattern {"slug":"..."} /-->` 引用了一个**区块样板**（Block Pattern）。样板是一组预先排好的区块，可以理解为「区块版的组件」。

样板放在 `patterns/` 目录下，每个文件一个，用 PHP 写。WordPress 会自动注册这个目录下的所有样板。

`patterns/hero.php`：

```php
<?php
/**
 * Title: 首页大图
 * Slug: cafe/hero
 * Categories: banner
 * Description: 一句招呼、一行介绍和一个去菜单的按钮。
 */
?>
<!-- wp:group {"align":"full","backgroundColor":"muted","style":{"spacing":{"padding":{"top":"var:preset|spacing|80","bottom":"var:preset|spacing|80"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group alignfull has-muted-background-color has-background" style="padding-top:var(--wp--preset--spacing--80);padding-bottom:var(--wp--preset--spacing--80)"><!-- wp:heading {"level":1,"fontSize":"x-large"} -->
<h1 class="wp-block-heading has-x-large-font-size"><?php echo esc_html__( '早上好，今天想喝点什么？', 'cafe' ); ?></h1>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p><?php echo esc_html__( '每周烘一次豆子，手冲、意式和甜点都在菜单里。', 'cafe' ); ?></p>
<!-- /wp:paragraph -->

<!-- wp:buttons -->
<div class="wp-block-buttons"><!-- wp:button -->
<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="<?php echo esc_url( home_url( '/menu/' ) ); ?>"><?php echo esc_html__( '看看菜单', 'cafe' ); ?></a></div>
<!-- /wp:button --></div>
<!-- /wp:buttons --></div>
<!-- /wp:group -->
```

`patterns/opening-hours.php`：

```php
<?php
/**
 * Title: 营业时间
 * Slug: cafe/opening-hours
 * Categories: text
 * Description: 两列：营业时间和地址。
 */
?>
<!-- wp:columns -->
<div class="wp-block-columns"><!-- wp:column -->
<div class="wp-block-column"><!-- wp:heading {"level":3,"fontSize":"medium"} -->
<h3 class="wp-block-heading has-medium-font-size"><?php echo esc_html__( '营业时间', 'cafe' ); ?></h3>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p><?php echo esc_html__( '周一至周五 8:00–20:00', 'cafe' ); ?><br><?php echo esc_html__( '周末 9:00–21:00', 'cafe' ); ?></p>
<!-- /wp:paragraph --></div>
<!-- /wp:column -->

<!-- wp:column -->
<div class="wp-block-column"><!-- wp:heading {"level":3,"fontSize":"medium"} -->
<h3 class="wp-block-heading has-medium-font-size"><?php echo esc_html__( '地址', 'cafe' ); ?></h3>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p><?php echo esc_html__( '梧桐路 12 号，地铁站 B 口出来右转', 'cafe' ); ?></p>
<!-- /wp:paragraph --></div>
<!-- /wp:column --></div>
<!-- /wp:columns -->
```

为什么样板用 PHP，而模板用纯 HTML？主要有两个原因：

- **国际化**：`esc_html__( '...', 'cafe' )` 把文字交给翻译系统，换成英文站点时，这些文字可以被翻译。模板是纯 HTML，做不到这一点，所以**有文字内容的部分最好抽成样板**。
- **动态值**：按钮链接用 `home_url( '/menu/' )` 生成，网站装在子目录下也不会出错。

样板头部的注释里，`Slug` 是引用时用的名字，`Title`、`Categories` 决定它在编辑器「插入 → 样板」面板里怎么显示。站长写页面时，也能从面板里插入「营业时间」样板，插入后就是普通的区块，可以随意修改。

## 第 6 步：functions.php，处理 theme.json 做不到的事

到现在为止，主题里还没有一行 PHP 逻辑。`theme.json` 能覆盖大部分样式需求，但有两件事它做不到：给区块增加一个**可选的样式**，以及把区块内容**接到自定义的数据上**。这两件事需要在 `functions.php` 里通过钩子来完成。

```php
<?php
/**
 * Cafe 主题的启动脚本。
 */

// 1. 区块样式：给「组」区块加一个「卡片」样式，编辑器侧栏里可选。
add_action( 'init', function () {
	register_block_style( 'core/group', array(
		'name'         => 'cafe-card',
		'label'        => __( '卡片', 'cafe' ),
		'inline_style' => '.wp-block-group.is-style-cafe-card{background:var(--wp--preset--color--muted);border-radius:16px;padding:var(--wp--preset--spacing--40);}',
	) );
} );

// 2. 区块绑定：把菜品的 price 字段格式化成「¥28」，绑定到段落上显示。
add_action( 'init', function () {
	register_block_bindings_source( 'cafe/price', array(
		'label'              => __( '菜品价格', 'cafe' ),
		'uses_context'       => array( 'postId' ),
		'get_value_callback' => function ( $source_args, $block ) {
			$price = get_post_meta( $block->context['postId'], 'price', true );
			return '' === $price ? '' : '¥' . $price;
		},
	) );
} );
```

### 区块样式

`register_block_style` 给「组」区块加了一个名为「卡片」的样式。站长选中任意一个组区块，侧栏的「样式」里就会多出「卡片」这一项，选中后区块会加上 `is-style-cafe-card` 这个 class。`inline_style` 里的 CSS 会在用到它的页面上自动输出。

注意 CSS 里用的也是 `theme.json` 生成的变量。等第 7 步切换到夜间配色时，卡片的背景色会跟着变，不用另写一套样式。

### 区块绑定

区块绑定是 WordPress 6.5 引入的机制：**让一个核心区块（段落、标题、图片、按钮）的内容从其他数据源读取。**核心自带一个 `core/post-meta` 数据源，可以直接读取已注册的 meta 字段：

```html
<!-- wp:paragraph {"metadata":{"bindings":{"content":{"source":"core/post-meta","args":{"key":"price"}}}}} -->
```

但它只能原样输出 `32`。想显示成「¥32」，就要注册自己的数据源 `cafe/price`：

- `uses_context: ['postId']` 声明需要当前文章的 ID。在 `post-template` 循环里，每张卡片拿到的是各自菜品的 ID。
- `get_value_callback` 返回要显示的值。价格为空就返回空字符串，所以没填价格的「拿铁」那一行什么都不显示，也不会报错。

刷新 `/menu/`，耶加雪菲手冲的卡片上出现了焦糖色的「¥32」。

这两段代码都挂在 `init` 钩子上，和上一篇注册文章类型的时机一样：等 WordPress 基本就绪后再注册。

### 为什么不用 wp_enqueue_scripts 引入 style.css

经典主题的 `functions.php` 里，第一件事通常是用 `wp_enqueue_style` 引入 `style.css`。而 cafe 主题的 `style.css` 里只有头部注释，没有任何样式，所以不需要引入。等到真的有 `theme.json` 表达不了的 CSS 时（比如某个动画），再写进 `style.css`，然后在 `wp_enqueue_scripts` 钩子里引入它。

## 第 7 步：风格变体

晚上的配色，不需要再做一个主题。`styles/` 目录下的每个 JSON 文件就是一套**风格变体**（Style Variation），格式和 `theme.json` 相同，只写需要覆盖的部分。

`styles/night.json`：

```json
{
	"$schema": "https://schemas.wp.org/trunk/theme.json",
	"version": 3,
	"title": "夜间",
	"settings": {
		"color": {
			"palette": [
				{ "slug": "base",     "color": "#1c1410", "name": "奶油底" },
				{ "slug": "contrast", "color": "#f3e9dc", "name": "深焙" },
				{ "slug": "accent",   "color": "#e0a370", "name": "焦糖" },
				{ "slug": "muted",    "color": "#2a1f19", "name": "拿铁" }
			]
		}
	},
	"styles": {
		"blocks": {
			"core/post-date": {
				"color": { "text": "#b8a593" }
			}
		}
	}
}
```

**slug 保持不变，只换颜色值。**模板、样板、区块样式里引用的都是 `base`、`accent` 这些 slug，颜色值一换，全站都跟着变。日期的颜色在 `theme.json` 里写的是一个固定色值，没有用 slug，所以要在变体里单独覆盖。这也说明了**尽量用预设变量、少写死色值**的好处。

站长在「外观 → 编辑器 → 样式」里能看到「夜间」这个选项，点击就能切换。选择结果存进前面说的第三层（数据库），所以同样不怕主题升级。

## 第 8 步：收尾、检查和打包

### Theme Check

官方插件 **Theme Check** 会用 WordPress.org 主题目录的审核标准检查主题。在 Playground 里装上它（后台「插件 → 安装插件」搜索 Theme Check），到「外观 → Theme Check」运行一遍。cafe 主题第一次检查的结果是：

```text
REQUIRED: Could not find the file readme.txt in the theme.
REQUIRED: No screenshot detected! Please include a screenshot.png or screenshot.jpg.
WARNING:  Could not find a copyright notice for the theme.
INFO:     Tags: is either empty or missing in style.css header.
```

逐条补齐：

- **`screenshot.png`**：主题列表里显示的缩略图，推荐 1200×900。直接截一张首页的图就行。
- **`readme.txt`**：主题说明、更新日志，以及版权声明（同时解决了 WARNING）：

```text
=== Cafe ===
Contributors: dibingfa
Requires at least: 6.8
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPLv2 or later
License URI: http://www.gnu.org/licenses/gpl-2.0.html

街角咖啡馆的区块主题。

== Description ==

一个给小咖啡馆用的区块主题：首页大图、营业时间、菜单网格，带一套夜间配色。
菜单页需要配合 Cafe Menu 插件（注册「菜品」类型）。

== Changelog ==

= 1.0.0 =
* 第一版。

== Copyright ==

Cafe WordPress Theme, (C) 2026 低并发宕机.
Cafe is distributed under the terms of the GNU GPL.
```

- **Tags**：在 `style.css` 头部的 `Text Domain` 下面加一行，用于主题目录的筛选：

```css
Tags: block-patterns, full-site-editing, style-variations, one-column, wide-blocks
```

再运行一遍，结果全部通过，只剩一条 INFO，提示「只用了一个 text domain，请确认它和主题目录名一致」。cafe 主题本来就是一致的。

### 国际化

前面样板里的文字都包在 `esc_html__( '...', 'cafe' )` 里，这是国际化的第一步。要真正提供翻译，需要用 WP-CLI 的 `wp i18n make-pot` 生成翻译模板，再用 Poedit 之类的工具翻译。如果只做中文站，到这一步就够了。

### 打包

把 `cafe/` 目录打成 zip，就能在任意 WordPress 后台的「外观 → 主题 → 上传主题」里安装：

```bash
zip -r cafe.zip cafe -x '*.DS_Store'
```

记得把 `cafe-menu` 插件也一起交给老板。菜单页依赖它。

## 完整的目录

```text
cafe/
├── style.css                # 主题信息头，没有 CSS
├── theme.json               # 设计规范：调色板、字体、字号、间距、布局、元素与区块样式
├── functions.php            # 区块样式「卡片」、区块绑定 cafe/price
├── readme.txt
├── screenshot.png
├── templates/
│   ├── index.html           # 兜底：文章列表、搜索结果、分类页
│   ├── front-page.html      # 首页
│   ├── single.html          # 文章
│   ├── page.html            # 页面
│   ├── page-wide.html       # 可选模板：宽版页面
│   ├── archive-dish.html    # 菜单 /menu/
│   └── 404.html
├── parts/
│   ├── header.html
│   └── footer.html
├── patterns/
│   ├── hero.php             # 首页大图
│   └── opening-hours.php    # 营业时间
└── styles/
    └── night.json           # 夜间配色

cafe-menu/
└── cafe-menu.php            # 「菜品」类型 + price 字段
```

## 常见的坑

做完一遍，下面几个是最容易出问题的地方：

- **改了模板文件，前台没变化。**站长（或者你自己）在编辑器里改过并保存了这个模板，数据库里的版本会覆盖主题文件。到「外观 → 编辑器 → 模板」里找到它，选「重置」，就会回到文件里的版本。这是区块主题最常见的困惑，也恰好是「用户层覆盖主题层」的体现。
- **区块显示「此区块包含意外或无效的内容」。**手写的区块标记里，注释中的 JSON 属性和下面的 HTML 对不上，比如设了 `backgroundColor: muted`，但 HTML 上没有 `has-muted-background-color` 这个 class。最稳妥的办法是在编辑器里拼好再复制出来。
- **`theme.json` 写错了，但页面没有报错。**JSON 语法错误会让整个文件被静默忽略，页面直接退回核心默认样式。在编辑器里加上 `$schema`，就能获得自动补全和校验。
- **价格不显示。**检查 `register_post_meta` 有没有设 `show_in_rest`；如果用的是核心的 `core/post-meta` 数据源，没注册或者不对 REST 可见的字段会直接被忽略。
- **自定义文章类型的 URL 404。**修改 `rewrite` 或 `has_archive` 之后，要到「设置 → 固定链接」点一次「保存」，刷新重写规则。

## 小结

回顾一下，cafe 主题把上一篇的概念都用上了：

| 上一篇的概念 | 在 cafe 主题里 |
| --- | --- |
| 模板层级 | `templates/` 下按名字匹配：`front-page`、`single`、`page`、`archive-dish`、`404`，最后落到 `index` |
| 主题与插件的分工 | 菜品类型和价格字段在 `cafe-menu` 插件里，菜单页长什么样在主题的 `archive-dish.html` 里 |
| theme.json | 调色板、字体、字号、布局，以及元素和区块的默认样式 |
| 钩子 | `functions.php` 在 `init` 上注册区块样式和区块绑定 |
| 不怕升级 | 站长的修改存在数据库的用户层里，覆盖主题文件但不改动它 |

写区块主题的思路和经典主题很不一样：**主题不再规定「页面必须是什么样」，而是提供一套设计规范和几个好用的起点，剩下的交给站长在编辑器里调整。**以前，侄子改页脚得改代码；现在，老板自己在编辑器里就能改，而且怎么改都不会超出 `theme.json` 规定的那几种颜色和字号。

这篇没有涉及自定义区块。如果核心区块都满足不了需求，比如要做一个「今日推荐」轮播，就需要用 React 写区块，那又是另一套工具链，留到以后再讲。

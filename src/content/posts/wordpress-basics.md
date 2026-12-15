---
title: WordPress 入门：主题、插件、钩子，以及它们是怎么拼起来的
description: 用一家小咖啡馆做官网和线上预约的过程，讲清 WordPress 里最常听到的几个词：核心、wp-content、文章类型与分类法、主题与模板层级、子主题、区块主题与 theme.json、插件、把它们串起来的钩子，以及 WooCommerce、Elementor 这些大插件到底是什么。写给会写代码、但没碰过 WordPress 的开发者。
date: 2026-12-15T09:30:00+08:00
tags: [WordPress, PHP, 建站]
draft: false
---

## 一个咖啡馆的官网

街角有家小咖啡馆，老板想要一个官网，需求很朴素：

- 首页放几张店里的照片和营业时间；
- 一个「菜单」页，列出咖啡和甜点，价格常改；
- 一个「店里的事」栏目，偶尔发发新豆子到货、周末活动；
- 最好能在线预约座位。

朋友推荐了 WordPress。装好之后，老板在后台挑了个好看的**主题**，网站立刻有了模样；又装了个预约**插件**，预约表单也有了。前两周一切顺利。

第三周出了问题。老板嫌页脚字太小，让会点代码的侄子改了主题里的 CSS。一个月后后台提示「主题有新版本」，老板点了更新，**页脚又变回小字，侄子改的东西全没了**。侄子又去搜，网上有人说「用子主题」，有人说「写个插件」，还有人说「在 functions.php 里加个钩子」。另一个朋友干脆建议「装个 Elementor，以后都拖拽着改」，还说要卖咖啡豆的话「上 WooCommerce」。

这几个词——主题、子主题、插件、钩子，还有 WooCommerce、Elementor——就是这篇要讲清的东西。它们不是零散的功能点，而是一套有分工的结构：**哪些东西归 WordPress 自己，哪些东西归你；归你的部分里，哪些管「长什么样」，哪些管「能做什么」；它们又是靠什么机制挂进 WordPress 的。**弄清这套分工，上面那个「改了又被覆盖」的问题就有了明确的答案。

下面按从外往里的顺序走一遍。

## WordPress 是什么

WordPress 是一个用 PHP 写的开源内容管理系统（CMS）。最早是博客程序，后来发展成能做企业官网、商城、会员站的通用建站平台。它跑在最常见的 Web 环境上：一个 PHP 运行时、一个 MySQL 或 MariaDB 数据库、一个 Web 服务器（Apache 或 Nginx）。截至 2026 年 12 月的 7.2 版本，官方推荐 PHP 8.3+、MySQL 8.4+ 或 MariaDB 10.11+；最低能跑在 PHP 7.4 上，但那些版本早已停止安全维护，新站不要用。

刚接触时最容易混的是两个网址：

| | WordPress.org | WordPress.com |
| --- | --- | --- |
| 是什么 | 开源软件本身，下载下来自己部署 | Automattic 公司基于 WordPress 提供的托管服务 |
| 服务器 | 你自己的（或买的虚拟主机） | 平台的 |
| 能否装任意主题、插件 | 能 | 取决于付费档位 |
| 能否改代码 | 能 | 基本不能 |

这篇讲的都是前者：自己部署、可以随便改的那个 WordPress。

从开发者的视角看，WordPress 有两个特点值得先记住：

1. **它不是框架，而是一个已经能用的应用。**装完就有后台、有文章、有用户、有评论。你写代码不是「从零搭」，而是「在一个跑着的系统上加东西、改东西」。
2. **它极度在意向后兼容。**十几年前的插件很多今天还能跑。代价是你会在代码里看到不少老式写法：全局函数、全局变量、PHP 和 HTML 混写。先接受它，别急着用现代框架的标准去评判。

## 核心与 wp-content：什么归它，什么归你

把 WordPress 解压后，目录大致是这样：

```text
wordpress/
├── index.php            # 所有前台请求的入口
├── wp-config.php        # 数据库连接、密钥等配置（安装时生成）
├── wp-admin/            # 后台
├── wp-includes/         # 核心函数库
└── wp-content/
    ├── themes/          # 主题
    ├── plugins/         # 插件
    ├── mu-plugins/      # 必用插件（需要时手动创建）
    └── uploads/         # 媒体库上传的文件
```

这里面有一条最重要的界线：

- **核心（Core）**：`wp-admin/`、`wp-includes/` 和根目录下的 `wp-*.php`。点击「更新 WordPress」时，这些文件会被整体替换。
- **`wp-content/`**：属于你。升级核心不会动它。

![WordPress 目录：核心文件升级时被覆盖，wp-content 下的内容升级时保留](/images/wordpress-basics/wp-content.svg)

*图：核心归 WordPress，wp-content 归你。*

所以 WordPress 世界的第一条规矩是：**永远不要改核心文件。**改了也能生效，但下次升级就没了，和侄子改主题 CSS 是同一个坑，只是更大。所有定制都应该放在 `wp-content/` 里，以主题或插件的形式存在。

还有两样东西不在这个目录树里，但同样重要：

- **`wp-config.php`**：数据库账号密码、安全密钥、调试开关（`WP_DEBUG`）等。它不属于核心，升级也不会覆盖。
- **数据库**：网站的全部内容（文章、页面、评论、用户）和大部分设置（当前启用的主题、已激活的插件、站点标题）都在数据库里，不在文件里。备份时文件和数据库两样都要备。

`mu-plugins/` 是「Must-Use 插件」目录。放进去的 PHP 文件会被自动加载，在后台既不能停用也不能删除。适合放「这个站离了它就不能跑」的代码，比如公司内部的安全策略。

## 内容模型：文章、页面，以及你自己的类型

在讲主题之前，先看 WordPress 里存的是什么。主题负责把这些东西展示出来，所以得先知道有哪些东西。

### 文章与页面

WordPress 内置两种最常用的内容：

- **文章（Post）**：有发布时间，按时间倒序出现在博客列表和 RSS 里，可以归入分类和标签。咖啡馆的「店里的事」就是文章。
- **页面（Page）**：没有时间概念的固定内容，可以有父子层级（比如「关于我们 / 团队」），不进 RSS。「菜单」「联系我们」是页面。

这两者在数据库里其实存在**同一张表** `wp_posts` 里，靠 `post_type` 字段区分，值分别是 `post` 和 `page`。附件（上传的图片）、导航菜单项、修订版本也都存在这张表里，只是 `post_type` 不同。

### 自定义文章类型

既然「类型」只是一个字段值，你自然也可以注册自己的类型。咖啡馆的菜单如果做成页面，每改一次价格都要在一大段文字里找；更好的做法是注册一个「菜品」类型，每个菜品一条记录，有名称、价格、图片：

```php
add_action( 'init', function () {
    register_post_type( 'dish', array(
        'label'        => '菜品',
        'public'       => true,
        'has_archive'  => true,          // 生成 /dish/ 列表页
        'show_in_rest' => true,          // 让区块编辑器和 REST API 能用
        'supports'     => array( 'title', 'editor', 'thumbnail' ),
    ) );
} );
```

注册后，后台左侧会多出一个「菜品」菜单，用法和文章一样。这就是**自定义文章类型**（Custom Post Type，简称 CPT）。商城插件里的「商品」、招聘插件里的「职位」，本质上都是 CPT。

（这段代码开头的 `add_action( 'init', ... )` 就是钩子，后面会专门讲。现在只需要知道：它的意思是「等 WordPress 初始化到 `init` 这一步时，执行这个函数」。）

### 分类法

**分类法**（Taxonomy）是给内容分组的方式。内置两种：

- **分类**（Category）：有层级，比如「活动 / 周末活动」。
- **标签**（Tag）：扁平，随手打，比如「埃塞俄比亚」「新品」。

同样可以自定义。给「菜品」注册一个「品类」分类法，分成「咖啡」「茶」「甜点」，菜单页就能按品类分组显示。

### 元数据

价格这种字段放哪？WordPress 用**元数据**（Meta）表来存：`wp_postmeta` 是一张键值表，一条记录就是「哪篇内容、哪个键、什么值」。菜品的价格就是 `post_id = 42, meta_key = price, meta_value = 28`。用户、分类、评论也各有一张 meta 表。

到这里，WordPress 的内容模型可以概括成一句话：**一切内容都是某种类型的 post，用分类法分组，用 meta 扩展字段。**

## 主题：网站长什么样

**主题**（Theme）决定网站的外观：版式、配色、字体，首页长什么样，文章页的标题放在哪。一个站点同一时间只启用一个主题，换主题就是换外观，内容不变。

主题是 `wp-content/themes/` 下的一个目录。最小的经典主题只需要两个文件：

```text
cafe-theme/
├── style.css      # 头部注释写主题名等信息，WordPress 靠它识别主题
└── index.php      # 兜底模板
```

`style.css` 的头部长这样：

```css
/*
Theme Name: Cafe Theme
Author: 侄子
Version: 1.0
Requires PHP: 7.4
*/
```

WordPress 扫描 `themes/` 目录时，读的就是这段注释。

### 模板层级

主题里最关键的概念是**模板层级**（Template Hierarchy）：WordPress 收到一个请求后，**怎么决定用哪个模板文件来渲染**。

以访问 `/menu/` 为例，完整流程是：

1. 请求进入 `index.php`，加载核心、插件、主题。
2. WordPress 解析 URL，发现这是一个 slug 为 `menu`、ID 为 12 的页面。
3. 按模板层级，**从最具体到最通用**依次找文件，用第一个存在的：

```text
page-menu.php   →   page-12.php   →   page.php   →   singular.php   →   index.php
```

4. 用找到的模板输出 HTML。

![一次请求的旅程：从 URL 到模板](/images/wordpress-basics/request-flow.svg)

*图：模板层级是「从具体到通用」的一串候选，最后一定落到 index.php。*

不同类型的请求有不同的候选链。几条常见的：

| 请求 | 候选模板（从具体到通用） |
| --- | --- |
| 一篇文章 | `single-post-{slug}.php` → `single-post.php` → `single.php` → `singular.php` → `index.php` |
| 一个菜品（CPT） | `single-dish-{slug}.php` → `single-dish.php` → `single.php` → `singular.php` → `index.php` |
| 菜品列表 `/dish/` | `archive-dish.php` → `archive.php` → `index.php` |
| 某个分类 | `category-{slug}.php` → `category-{id}.php` → `category.php` → `archive.php` → `index.php` |
| 搜索结果 | `search.php` → `index.php` |
| 找不到 | `404.php` → `index.php` |

这套机制的好处是**按需覆盖**：主题可以只写一个 `index.php` 应付所有页面，等需要「菜单页长得不一样」时，再加一个 `page-menu.php`，其他页面完全不受影响。

所以你会发现：**WordPress 里没有「路由配置」**。URL 对应什么内容由 WordPress 解析，内容用什么模板渲染由文件名决定。

### 模板里写什么

经典主题的模板是 PHP 和 HTML 混写的，核心是一个叫 **The Loop** 的循环：

```php
<?php get_header(); ?>

<main>
  <?php while ( have_posts() ) : the_post(); ?>
    <article>
      <h1><?php the_title(); ?></h1>
      <?php the_content(); ?>
    </article>
  <?php endwhile; ?>
</main>

<?php get_footer(); ?>
```

模板自己不查数据库。WordPress 在选模板之前已经按 URL 查好了内容，模板只管 `have_posts()` / `the_post()` 一条条取出来展示。文章页取到一条，列表页取到多条，用的是同一个循环。`get_header()` 和 `get_footer()` 分别引入 `header.php` 和 `footer.php`，这是经典主题拆分公共部分的方式。

### functions.php

主题里还有一个特殊文件 `functions.php`。它不是模板，**每次请求都会被加载**，作用类似主题的「启动脚本」：声明主题支持哪些功能（特色图片、自定义 Logo）、引入 CSS 和 JS、注册导航菜单位置。

```php
add_action( 'wp_enqueue_scripts', function () {
    wp_enqueue_style( 'cafe-style', get_stylesheet_uri() );
} );

add_action( 'after_setup_theme', function () {
    add_theme_support( 'post-thumbnails' );
    register_nav_menus( array( 'primary' => '主导航' ) );
} );
```

`functions.php` 里能写任何 PHP，这既是方便也是陷阱，后面讲插件时会说到。

## 子主题：改主题而不怕升级

回到侄子的问题。他直接改了别人写的主题，主题一更新，文件被整体替换，改动就没了。和「不要改核心」是同一个道理：**不要改你不维护的代码。**

WordPress 的解法是**子主题**（Child Theme）。子主题是一个新的主题目录，在 `style.css` 里用 `Template` 声明「我的父主题是谁」：

```css
/*
Theme Name: Cafe Child
Template: cafe-theme
*/
```

启用子主题后，WordPress 的规则是：

- **模板文件**：先在子主题里找，找不到再去父主题找。子主题里放一个 `footer.php`，就替换了父主题的页脚；其他模板照旧用父主题的。
- **`functions.php`**：两个都加载，子主题的先加载，父主题的后加载。它们是叠加关系，不是替换。
- **父主题升级**：只替换父主题目录，子主题不受影响。

侄子要做的就是：建一个子主题，把改页脚字号的 CSS 写进子主题的 `style.css`，启用子主题。以后父主题随便升级。

子主题适合「整体喜欢这个主题，只想改一部分」的情况。如果改动多到一半模板都要覆盖，那其实是在做一个新主题了。

## 区块编辑器与区块主题：现在的默认方式

上面讲的是**经典主题**：模板是 PHP 文件，外观改动靠写代码。这套机制最能说明 WordPress 的运作原理，所以先讲。但从 2018 年的 5.0 版本起，WordPress 引入了**区块编辑器**（社区里常叫它的项目代号 Gutenberg），之后逐步发展出**区块主题**和**全站编辑**（Full Site Editing，FSE）。今天新装的 WordPress 默认就是区块主题，7.2 自带的默认主题 Ipsum 也是。

### 区块

区块编辑器把内容拆成一个个**区块**（Block）：段落、标题、图片、按钮、列、表格，每个都是一块。写文章就是往页面里摆区块。存进数据库时，区块用 HTML 注释标记边界：

```html
<!-- wp:heading -->
<h2 class="wp-block-heading">本周新豆</h2>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p>埃塞俄比亚耶加雪菲，花香明显。</p>
<!-- /wp:paragraph -->
```

### 区块主题

区块主题把同一个思路扩展到了整个网站：**不只是正文，页头、页脚、文章页的版式本身也是区块拼出来的。**于是模板文件从 PHP 变成了 HTML：

```text
ipsum/
├── style.css
├── theme.json          # 全局样式与设置
├── functions.php       # 可选
├── templates/          # 模板：index.html、single.html、page.html、404.html ……
├── parts/              # 模板片段：header.html、footer.html ……
├── patterns/           # 区块样板：一组预先排好的区块，比如「首页大图」
└── styles/             # 风格变体：同一主题的几套配色
```

**模板层级的规则不变**，只是候选文件从 `page.php` 变成了 `templates/page.html`。WordPress 判断一个主题是不是区块主题，看的就是它有没有 `templates/index.html`。

最大的变化在使用方式：**站长可以在后台的「编辑器」里直接拖拽修改页头、页脚和模板**，不用碰代码。改动保存在数据库里，覆盖主题文件里的版本，主题升级也不会冲掉。咖啡馆老板如果一开始用的是区块主题，改页脚字号这件事根本不需要侄子。

### theme.json

`theme.json` 是区块主题的配置中心，用一个 JSON 文件声明全站的设计规范：调色板、字体、字号阶梯、内容宽度、各类区块的默认样式。

```json
{
  "$schema": "https://schemas.wp.org/trunk/theme.json",
  "version": 3,
  "settings": {
    "color": {
      "palette": [
        { "slug": "coffee", "color": "#6f4e37", "name": "咖啡色" },
        { "slug": "cream",  "color": "#fff8e7", "name": "奶油色" }
      ]
    },
    "layout": { "contentSize": "720px" }
  },
  "styles": {
    "typography": { "fontSize": "18px" }
  }
}
```

这里声明的颜色会出现在编辑器的取色器里，站长只能从这几个颜色里选。这是 `theme.json` 的另一层作用：**给站长自由，但把自由限定在设计规范之内。**经典主题时代这些都要靠 CSS 和 PHP 一点点拼出来。

### 两种主题怎么选

| | 经典主题 | 区块主题 |
| --- | --- | --- |
| 模板 | `.php` 文件 | `templates/*.html` |
| 改外观 | 写代码 | 后台编辑器拖拽，或改 `theme.json` |
| 样式配置 | CSS + `functions.php` | `theme.json` |
| 菜单、小工具 | 后台「菜单」「小工具」页面 | 导航区块、模板片段 |
| 适合 | 维护老站、需要高度定制的 PHP 逻辑 | 新站 |

新站直接用区块主题。经典主题依然完全受支持，大量老站和商业主题还在用，所以两者都得认识。

## 插件：网站能做什么

**插件**（Plugin）给网站加功能：预约、表单、商城、SEO、缓存、备份。和主题不同，**插件可以同时启用很多个**。

插件是 `wp-content/plugins/` 下的一个 PHP 文件或一个目录，同样靠头部注释被识别：

```php
<?php
/**
 * Plugin Name: Cafe Menu
 * Description: 注册「菜品」类型和「品类」分类法。
 * Version: 1.0
 */

add_action( 'init', function () {
    register_post_type( 'dish', array( /* …… */ ) );
} );
```

这就是一个完整的插件。放进去，后台「插件」页面就能看到它，点「启用」生效。

### 主题和插件的分工

前面「菜品」类型的注册代码，放在主题的 `functions.php` 里也能跑。那该放哪？

判断标准只有一个：**换掉主题之后，它还应该在吗？**

- 页脚字号、首页版式、按钮颜色：换主题后变了是预期的，放**主题**。
- 菜品类型、预约功能、表单：换主题后要是没了，菜单页直接 404，预约记录也看不到了，放**插件**。

![主题与插件的分工](/images/wordpress-basics/theme-vs-plugin.svg)

*图：主题管「长什么样」，插件管「能做什么」。*

把功能写进 `functions.php` 是 WordPress 圈子里最常见的错误之一，因为它最方便：不用新建文件，加几行就生效。等到哪天要换主题，才发现一半功能跟着主题一起没了。

### 选插件的几个习惯

插件能执行任意 PHP，权限和核心一样大。一个有漏洞的插件就能拖垮整站，所以装插件要有点纪律：

- 优先从 WordPress.org 官方插件目录装，看最近更新时间、活跃安装数、支持的 WordPress 版本。
- 功能重叠的插件只留一个，两个 SEO 插件同时启用基本都会打架。
- 不用的插件**删除**，不只是停用。停用的插件文件还在服务器上，漏洞也还在。

## 钩子：主题和插件挂进 WordPress 的方式

到这里还剩一个问题：主题和插件都不改核心代码，那它们是怎么改变 WordPress 的行为的？

答案就是前面代码里反复出现的 `add_action`。**钩子**（Hook）是 WordPress 核心在执行流程里预先留好的挂载点。核心跑到某个位置时，会喊一声「我到这儿了，有谁要做点什么？」，所有挂在这个点上的函数就会依次执行。

主题、插件，乃至 WordPress 核心自己的很多功能，都是靠钩子挂上去的。这就是 WordPress 不用改核心也能被无限扩展的原因。

钩子分两种。

### Action：到点了，做件事

**Action** 是一个时间点。核心执行到这里时调用你的函数，不关心你返回什么。

```php
// 在 <head> 里插入一段统计代码
add_action( 'wp_head', function () {
    echo '<script src="https://stats.example.com/cafe.js" defer></script>';
} );
```

核心里对应的位置就是一句 `do_action( 'wp_head' )`。主题模板里的 `wp_head()` 函数做的就是这件事，所以经典主题的 `header.php` 里**必须**调用 `wp_head()`，否则插件想往页面头部加东西都会失效。这是自己写经典主题时最常漏的一行。

### Filter：把值改一下，交回去

**Filter** 是一个数据经过的关口。核心把一个值交给你，你改完**必须返回**，核心再拿着返回值继续往下走。

```php
// 菜品页标题后面自动加上价格
add_filter( 'the_title', function ( $title, $post_id ) {
    if ( get_post_type( $post_id ) !== 'dish' ) {
        return $title;
    }
    $price = get_post_meta( $post_id, 'price', true );
    return $price ? "{$title} · ¥{$price}" : $title;
}, 10, 2 );
```

核心里对应的是 `apply_filters( 'the_title', $title, $post_id )`。Filter 最常见的错误是**忘了 return**：函数返回了 `null`，全站标题就都消失了。

![钩子：执行流程上的挂载点](/images/wordpress-basics/hooks.svg)

*图：Action 是时间点，Filter 是数据关口。*

### 优先级与参数

`add_filter( 'the_title', $fn, 10, 2 )` 后面两个数字：

- **10 是优先级**。同一个钩子上可以挂很多函数，数字小的先执行，默认就是 10。想在别人之后再改一遍，就用 20。
- **2 是接收的参数个数**。默认只传第一个参数，想拿到 `$post_id` 就得写 2。

### 几个必须认识的钩子

一次前台请求里，核心按顺序触发的几个关键 Action：

| 钩子 | 时机 | 常用来做什么 |
| --- | --- | --- |
| `plugins_loaded` | 所有插件文件加载完 | 插件之间互相检测、初始化 |
| `after_setup_theme` | 主题的 `functions.php` 加载完 | 声明主题支持的功能 |
| `init` | WordPress 基本就绪 | 注册文章类型、分类法、短代码 |
| `wp_enqueue_scripts` | 准备输出前台资源时 | 引入 CSS、JS |
| `template_redirect` | 选模板之前 | 跳转、访问控制 |
| `wp_head` / `wp_footer` | 输出 `<head>` 里 / `</body>` 前 | 插入 meta、统计脚本 |

注意加载顺序：**插件先于主题加载**。这也是为什么注册文章类型要挂在 `init` 上，而不是在文件里直接调用：挂到 `init` 上，就不用操心「这时候某个依赖准备好了没有」。

理解了钩子，再回头看 WordPress 的结构就清楚了：**核心提供流程和挂载点，主题和插件往挂载点上挂函数，三者通过钩子协作，谁也不用改谁的代码。**子主题能「插」到父主题前面、插件能改主题输出的标题，靠的都是这一套。

## 生态里的大家伙：WooCommerce、Elementor 们

学 WordPress 时，最常和它一起出现的名字是 WooCommerce 和 Elementor。很多人第一次听会以为它们是 WordPress 的某个版本或者另一套系统。其实**它们都只是插件**，和前面那个几十行的「Cafe Menu」是同一种东西，只是体量大到自成一个生态。

用前面学的概念去拆它们，比记住它们的功能清单更有用。

![WordPress 生态的分层：核心在最底下，WooCommerce、Elementor 这些大插件在中间，它们各自的扩展插件和配套主题在最上面](/images/wordpress-basics/ecosystem.svg)

*图：大插件本身也留了钩子，于是长出了「插件的插件」。*

### WooCommerce：把 WordPress 变成商城

咖啡馆生意好起来，老板想在网上卖挂耳包和咖啡豆。这时候要装的就是 **WooCommerce**：WordPress 上使用最广的电商插件，由 Automattic（也就是运营 WordPress.com 的那家公司）开发，免费开源，WordPress.org 上的活跃安装量在 700 万以上。装上之后，网站就有了商品、购物车、结账、订单、库存、优惠券、运费和税费这一整套功能。

拆开看，它用的全是前面讲过的机制：

- **商品是自定义文章类型**：WooCommerce 注册了 `product` 类型，和我们注册的 `dish` 是一回事。商品分类 `product_cat`、商品标签 `product_tag` 是它注册的**分类法**，价格、库存、SKU 这些字段存在**元数据**里。
- **订单有自己的表**：订单早期也存成 post，但订单量一大，`wp_posts` 加 `wp_postmeta` 的查询就扛不住了。现在默认使用「高性能订单存储」（HPOS），订单放在 `wp_wc_orders` 等专门的表里。这也说明了「一切皆 post」的边界：**它适合内容，不太适合大量的交易数据。**
- **模板可以被主题覆盖**：商品页、购物车、结账页的模板在插件的 `templates/` 目录里。主题只要建一个 `woocommerce/` 子目录，放进同名文件，就能替换掉它，和子主题覆盖父主题是同一个思路。比如主题里放 `woocommerce/single-product.php`，就接管了商品详情页。
- **到处是钩子**：WooCommerce 自己的页面也是靠钩子拼起来的。商品详情页右侧的标题、价格、简介、「加入购物车」按钮，分别挂在 `woocommerce_single_product_summary` 这个 Action 上，优先级是 5、10、20、30。想在价格和按钮中间插一行「满 99 包邮」，不用改任何模板：

```php
add_action( 'woocommerce_single_product_summary', function () {
    echo '<p class="free-shipping">满 99 元包邮</p>';
}, 25 );  // 价格是 10，简介是 20，按钮是 30，25 正好插在简介和按钮之间
```

这就是优先级数字的实际用处。

WooCommerce 本身只是个底座。支付网关（支付宝、Stripe）、订阅、会员、预订都是单独的**扩展**，也就是挂在 WooCommerce 钩子上的「插件的插件」，有免费的，也有很多付费的。选主题时也要注意，主题有没有为 WooCommerce 做过样式适配，商店页好不好看差别很大。

### Elementor：拖拽搭页面

**Elementor** 是另一类东西：**页面构建器**（Page Builder），WordPress.org 上的活跃安装量在 1000 万以上。它提供一个可视化的拖拽编辑器，把标题、图片、按钮、轮播、表单这些「小组件」（Widget）拖到页面上，所见即所得地调间距、颜色、动画，不用写一行代码。很多建站公司给客户交付网站，用的就是「某个主题 + Elementor」。

听起来和区块编辑器很像，事实上也是：两者都是「把页面拆成块来拼」。区别在于来历和归属：

| | 区块编辑器 | Elementor |
| --- | --- | --- |
| 来自 | WordPress 核心自带 | 第三方插件（免费版 + 付费的 Pro） |
| 内容怎么存 | 带注释标记的 HTML，在 `post_content` 里 | JSON，在元数据 `_elementor_data` 里 |
| 停用之后 | 不存在「停用」这回事 | 只剩一份纯文本副本，排版全没了 |
| 出现时间 | 2018 年起 | 早于区块编辑器，填补了当年核心编辑器太弱的空白 |

Elementor 流行，是因为在区块编辑器成熟之前，WordPress 自带的编辑器基本只是一个富文本框，想做个像样的落地页只能写代码。Elementor 把这件事变成了拖拽。

用前面的概念拆它：

- 它是**插件**，不是主题。但它和主题的关系很紧密：它提供「Elementor 画布」（`elementor_canvas`）之类的**页面模板**，选了之后主题的页头页脚都不显示，整页交给 Elementor 渲染。官方还配了一个几乎什么都不做的空白主题 Hello Elementor，专门给它当底座。付费的 Elementor Pro 进一步提供「主题构建器」，连页头、页脚、文章页模板都能用它来画。**到了这一步，主题的工作实际上被一个插件接管了。**
- 它的设计数据存在**元数据**里，前台渲染由它自己负责；`post_content` 里只同步一份纯文本，供搜索和停用后兜底。所以页面一旦用 Elementor 做了，**就离不开 Elementor**。这是选型时最该想清楚的一点，常被叫作「锁定」。
- 它也有自己的钩子，开发者可以注册自己的小组件（`elementor/widgets/register`），于是同样长出了一大批「Elementor 的插件」。

### 该不该用

对咖啡馆来说：

- **要卖东西就上 WooCommerce**，这件事基本没有悬念。在 WordPress 上自己写购物车和结账，等于重新发明一个不太好用的 WooCommerce。
- **页面构建器要慎重**。如果用的是区块主题，区块编辑器加上主题自带的区块样板，已经足够做出营业时间、菜单、活动这些页面，不需要再加一层。Elementor 的价值在于设计自由度高、能做复杂布局，而且很多设计师已经用熟了。代价是多一个很重的插件（页面加载更慢），外加前面说的锁定。已经在用 Elementor 的老站就继续用，新站建议先试试区块编辑器够不够。

除了这两个，后台里还经常能看到几个「常见款」，名字认识一下就行：Yoast SEO（SEO）、Contact Form 7 和 WPForms（表单）、Advanced Custom Fields（简称 ACF，给内容加自定义字段的界面，本质上是在帮你管理**元数据**）、LiteSpeed Cache 一类的缓存插件。用前面的概念都能拆开：它们要么注册了类型、要么管理元数据、要么挂在某个钩子上改输出。

## 其他常听到的概念

下面这些在日常开发里也会碰到，各用一两段说清是什么。

**短代码**（Shortcode）：在正文里写 `[cafe_hours]`，渲染时被替换成一段 HTML。用 `add_shortcode( 'cafe_hours', $fn )` 注册。这是区块出现之前让站长在正文里插入动态内容的主要方式，现在新功能更推荐做成区块，但大量插件仍在用短代码。

**小工具与菜单**：经典主题里，侧边栏的「最新文章」「标签云」叫**小工具**（Widget），在后台「外观 → 小工具」里拖放；导航在「外观 → 菜单」里配置，主题用 `register_nav_menus()` 声明菜单位置。区块主题里，这两样分别由模板片段和导航区块取代。

**REST API**：WordPress 内置一套 JSON 接口，入口是 `/wp-json/`，比如 `/wp-json/wp/v2/posts` 返回文章列表。区块编辑器本身就是通过它读写内容的。注册 CPT 时写 `show_in_rest => true`，菜品就会出现在 `/wp-json/wp/v2/dish`。前后端分离（Headless WordPress）用的也是这套接口：WordPress 只当内容后台，前台用 Next.js、Astro 之类另外写。

**多站点**（Multisite）：一套 WordPress 程序管理多个站点，共用核心、主题和插件文件，每个站点有自己的内容表。适合连锁店每家分店一个子站这类场景。单站用不上，开启后改回来也麻烦，没有明确需求不要开。

## 回到咖啡馆

把这些概念放回开头的场景，那个网站现在应该是这样分工的：

- **核心**：一个字不改，后台点更新就行。
- **主题**：用一个区块主题，页脚字号在后台编辑器里改，或者在子主题的 `theme.json` 里改，都不怕升级。
- **插件**：预约用现成插件；「菜品」类型和「品类」分类法写成一个自己的小插件，以后换主题，菜单页还在。
- **钩子**：自己的插件靠 `init` 注册类型、靠 `the_title` 给菜品标题加价格，都不碰别人的代码。
- **WooCommerce**：要卖咖啡豆时再装，「满 99 包邮」的提示挂在它的钩子上。
- **Elementor**：区块编辑器够用，就先不装。

侄子当初那个问题，答案其实就是一句话：**改动放在你自己维护的那一层，通过钩子或覆盖机制挂上去，而不是直接改别人的文件。**

## 小结：概念速查

| 概念 | 是什么 | 放在哪 | 负责什么 |
| --- | --- | --- | --- |
| 核心 | WordPress 程序本身 | `wp-admin/`、`wp-includes/` | 流程、后台、挂载点；升级时被替换，不要改 |
| `wp-config.php` | 站点配置 | 根目录 | 数据库连接、密钥、调试开关 |
| 文章 / 页面 | 内置的两种内容 | 数据库 `wp_posts` | 有时间的内容 / 固定内容 |
| 自定义文章类型 | 自己注册的内容类型 | 插件里注册 | 菜品、商品、职位等业务内容 |
| 分类法 | 内容分组方式 | 插件里注册 | 分类（有层级）、标签（扁平）、自定义分组 |
| 元数据 | 内容的附加字段 | 数据库 meta 表 | 价格、库存等结构化字段 |
| 主题 | 网站外观 | `wp-content/themes/` | 长什么样；同时只启用一个 |
| 模板层级 | 选模板文件的规则 | 核心 | 从具体到通用，落到 `index` |
| 子主题 | 继承父主题的主题 | `wp-content/themes/` | 局部覆盖父主题，不怕父主题升级 |
| 区块主题 | 用区块组成模板的主题 | `templates/`、`parts/` | 站长可在后台编辑全站版式 |
| `theme.json` | 区块主题的设计规范 | 主题根目录 | 调色板、字体、布局、区块默认样式 |
| 插件 | 功能扩展 | `wp-content/plugins/` | 能做什么；可同时启用多个 |
| 钩子 | 核心留出的挂载点 | 核心触发，主题/插件挂载 | Action 做事，Filter 改值 |
| WooCommerce | 电商插件 | `wp-content/plugins/` | 商品（CPT）、购物车、结账、订单；扩展靠它自己的钩子 |
| Elementor | 页面构建器插件 | `wp-content/plugins/` | 拖拽搭页面，数据存在元数据里；停用后排版丢失 |

这篇只讲了「是什么」和「怎么分工」。[下一篇](/posts/wordpress-theme-development/)会动手从零写一个主题，把模板层级、`theme.json` 和钩子在一个真实的项目里串起来。

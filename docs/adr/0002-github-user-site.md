# 站点改为 GitHub 用户站，部署在根路径

**Status**: accepted

站点原本是 GitHub **项目站**（仓库 `zhuxubin/web`），因此必须挂在 `https://zhuxubin.github.io/web/` 子路径下，`astro.config.mjs` 里的 `base = '/web'`、`rehype-base-paths` 插件、`robots.txt` 里的 Sitemap 地址都是它的副产品。为了让 URL 更短、去掉 `/web` 前缀，仓库改名为 `zhuxubin.github.io`，走 GitHub **用户站**，站点直接部署在 `https://zhuxubin.github.io/`，`base` 整个删除，补前缀的插件一并移除。

## Considered Options

- **自定义域名**：同样可以得到根路径，但需要自有域名与 DNS 配置，当前没有域名，收益不足以抵消维护成本。
- **换托管平台**（Vercel / Netlify / Cloudflare Pages）：可以根路径部署，但要迁移 CI 与发布流程，只为一个路径前缀不值得。
- **保留项目站、继续用 `/web`**：即现状，被需求否决。

## Consequences

- 旧地址 `/web/posts/<slug>/` 一律 404，不做跳转兜底；站点上线不久、文章量小，若之后发现某个旧链接流传较广，再单独补跳转页。
- 仓库改名、以及 GitHub Pages 的 Source 设置都在 GitHub 网页上完成，**不在代码里**；改名后本地需要同步 `git remote set-url`。
- 再挂到子路径部署（或加自定义域名）时，`base` 与补前缀插件需要重新引入，不能只改 `site`。

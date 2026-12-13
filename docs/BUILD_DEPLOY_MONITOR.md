# 构建、部署与监控

本文档定义阶段 7 建立的静态站点发布流程。

## 一、本地构建

环境要求：Node.js 20.19。

```bash
npm run verify
npm run build
npm run check:dist
```

`npm run build` 只把以下内容放入 `dist/`：

- 十个学生/报告 HTML 页面（包含学习诊断页）。
- `auth.js`、`cloudbase.js`。
- `assets/`。
- `admin/`。
- `.nojekyll`、`health.json`、`deploy-manifest.json`。

云函数、API 后端、文档、脚本、数据库备份、开发服务器和历史副本不会进入发布包。

## 二、部署工作流

`.github/workflows/pages.yml` 在以下情况运行：

- 向 `main` 推送：检查、构建、部署和线上冒烟。
- 面向 `main` 的 Pull Request：检查、构建和发布包校验，不部署。
- 手动触发：检查、构建、部署和线上冒烟。

首次启用时，GitHub 仓库 `Settings → Pages → Build and deployment → Source` 必须选择 `GitHub Actions`。

部署使用：

- `actions/configure-pages@v5`
- `actions/upload-pages-artifact@v4`
- `actions/deploy-pages@v4`

发布环境为 `github-pages`，只允许 `main` 部署。

## 三、健康检查

发布包包含：

- `health.json`：版本、commit、构建时间和状态。
- `deploy-manifest.json`：每个发布文件的大小和 SHA-256。

`scripts/smoke-deployment.js` 只读检查：

- `health.json`
- 首页
- 实验注册表
- 平台核心
- 整合层
- 记忆报告入口
- 教师后台入口

部署工作流会在上线后立即运行一次。`.github/workflows/pages-monitor.yml` 每小时第 17 分钟运行，并支持手动触发。

本地或手动检查：

```bash
npm run monitor -- https://xuhangc897-arch.github.io/brain-ai-platform/
```

监控不登录、不提交表单、不读取学生数据、不调用 AI，也不写入 CloudBase。

## 四、发布顺序

仅静态页面变更：

1. 完成自动和人工测试。
2. 推送功能分支并创建 PR。
3. 等待 PR 构建检查通过。
4. 合并到 `main`。
5. 等待 Pages deploy job 成功。
6. 检查 deploy job 的线上冒烟结果。
7. 用无痕窗口人工检查首页、一个实验、报告和教师后台。

涉及实验记录 schema 时，仍必须先部署兼容新旧版本的 CloudBase 云函数，再部署静态页面。

## 五、回滚

1. 找到最后一个健康的 `main` commit。
2. 对故障 PR 创建 `git revert`，不要重写 `main` 历史。
3. 合并回滚 PR。
4. Pages 工作流自动重新构建和部署。
5. 检查线上冒烟和 `health.json` commit。

不要只回滚某一个公共脚本。注册表、平台核心、页面运行时、整合层和调用页面必须作为同一静态版本发布。

## 六、故障处理

- 构建失败：查看 `verify`、`build` 或 `check:dist` 的首个失败步骤。
- Pages 部署失败：确认 Pages Source 为 GitHub Actions，workflow 具有 `pages: write` 和 `id-token: write`。
- 冒烟失败：检查 Pages URL、缓存、`health.json` 和缺失资源；不要立即重跑覆盖证据。
- 定时监控失败：先手动触发一次，确认是暂时网络问题还是持续资源缺失。
- 页面脚本版本不一致：执行完整回滚或完整重新部署，不要手工覆盖单文件。

## 七、页面加载提示与性能检查

- 首页、资格审查、四个实验、海报和名侦探对决引用 `assets/page-loading.js`。构建时将该小型启动组件内嵌到 HTML，并从实际非 defer 脚本生成关键资源 preload，不新增线上加载提示脚本请求。直接运行源码开发服务时仍使用外链脚本；性能验收必须使用 `dist/`。
- 加载组件在 body 出现后使用原生 dialog 阻止提前操作。只有页面完成既有状态恢复、渲染、必要监听和主题控件初始化后才调用 `ready()`，不以 window.load、视频、预取或辅助功能完成作为就绪条件。
- 等待满三秒显示已等待时间，八秒说明加载较慢，二十秒提供重新加载与返回首页；不承诺剩余秒数、不自动刷新、不清理草稿。关键脚本或样式失败立即显示恢复入口；辅助资源失败不重新遮挡实验。
- 首页身份检查不等待案件剧情脚本和剧情样式。案件组件在使用前确认已准备；教师服务异常只显示失败重试，未通过认证不开放首页操作。
- `assets/case-resources.js` 为当前案件补齐首屏依赖，路由来自注册表。`npm run check:loading` 对照各目标页的实际资源引用检查遗漏和失效地址；新增、移除或版本化依赖时必须同步维护清单。省流量模式不预取。
- 四个实验的行为监听在开放操作前绑定；其他辅助脚本使用 defer，等待 DOMContentLoaded 后再通过既有 afterFirstPaint 回调初始化。主题和手机控件可提前、幂等初始化，不能继续等待辅助脚本完成。
- 浏览器返回缓存恢复时关闭导航加载提示，并恢复案件进入按钮。重试只重新加载页面，沿用既有状态保存与恢复规则，不改变各实验阅读子页的刷新行为。

自动检查：`npm run check:loading` 已纳入 `npm run verify`；`npm run check:dist` 验证发布页面确实内嵌加载组件并预加载平台核心。

可选真实浏览器回归：在可解析 `playwright` 模块的环境中运行 `node scripts/check-page-loading-browser.js`，必要时用 `BROWSER_EXECUTABLE_PATH` 指定本机 Chromium/Edge。先运行 `npm run build`。测试仅访问临时本地服务器并拦截外部请求，使用虚构游客上下文，输出位于 `artifacts/loading-audit/`；不调用线上学生、教师或 AI 服务。脚本用 `HEAD` 的 HTML 与发布包做合成延迟对比，提交后再次比较须指定原基线 `LOADING_BASELINE_REF`。

开发控制台可读取 `BrainPageLoading.getTimings()`：`readyMs` 为加载组件启动到核心就绪的毫秒数，`navigationReadyMs` 为当前文档导航起点到核心就绪的毫秒数。首页另有 `brain:identity-ready` 性能标记。这些指标只在当前页面内存中保存，不收集身份或 token；前一页面点击到目标页就绪的时间由浏览器回归脚本或现场测速记录。

本地合成延迟结果不能替代学校网络、GitHub Pages 响应和真实 CloudBase 教师认证测试。完整发布所有页面、主题脚本、加载组件和案件资源清单；回滚时一起恢复，本次不需要数据迁移。

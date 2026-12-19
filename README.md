# 火羽粉丝年度报告 · 离线生成器

面向粉丝的 Windows 桌面应用：输入 B 站 uid 或直播间昵称，在本机生成一份 2026 年度总结报告（HTML）。
全部离线完成，不联网、不上传任何数据。

## 效果预览

输入界面：

![输入界面](docs/preview-app.png)

生成的年度报告（示例来自内置的匿名预览版 `preview.html`）：

![报告首页](docs/preview-report-hero.png)

<p align="center">
  <img src="docs/preview-report-words.png" width="49%" alt="弹幕与高频词">
  <img src="docs/preview-report-quote.png" width="49%" alt="随机一句原话">
</p>

![粉丝称号](docs/preview-report-badges.png)

## 用起来是什么样

1. 解压 release 里的 zip，双击 `HinomeAnnualReport.exe`
2. 输入 uid 或昵称，点「生成我的年度报告」
3. 报告自动打开，同时保存在软件目录下的 `reports/`（源码运行则是项目根目录的 `reports/`）

界面上的两个附加选项：

- **匿名分享**：把报告里的名称与 uid 打码，文件名改为 `2026_anonymous.html`，方便转发
- **查看示例报告**：打开内置的 `preview.html`，是用 0 号 uid 生成的匿名宣传样例

## 数据来源

| 内容 | 来源 |
|---|---|
| 弹幕 / SC / 礼物 / 上舰 / 进场 | 手机 `live-capture` 的 `capture.db` 优先，`hinome-events` 2026 存档补齐，按「用户 + 秒级时间 + 内容」去重 |
| 场次信息 | 上述存档的 `live` 元数据 |
| 报告里的「一句原话」 | `live-archive` 的摘录产物，只取大小姐自己的逐字稿原句（jp/zh），不含 SC、弹幕、校勘说明 |

数据包只覆盖 **2026 年**，`data/` 下为 `index.json.gz`、`year-2026.json.gz`、`manifest.json`、`quotes.json`。
这些文件是离线运行必需的，**必须随仓库提交**（合计约 50 MB，单文件均小于 GitHub 的 100 MB 限制）。

## 目录结构

```
main.js / preload.js / report-worker.js   主进程、IPC、数据聚合 Worker
renderer/                                输入界面
template.html                            自包含报告模板（占位符 __REPORT_DATA__）
preview.html                             内置示例报告（scripts/build_preview.js 生成）
data/                                    离线数据包（提交到 git）
icon.png                                 火字 logo（同时写入 exe 图标）
scripts/
  build_dist.py                          组装绿色便携目录 dist/HinomeAnnualReport/
  build_quotes.py                        从 live-archive 更新 data/quotes.json
  build_preview.js                       重新生成 preview.html
  build_merged_2026.py                   重建 2026 数据包（需本地两库，CI 不跑）
docs/                                    README 用的界面与报告预览截图
.github/workflows/release.yml             构建 + 打 zip + 发布 Release
```

## 本地构建

需要 Python 3、Node 22、npm。

```bash
npm install                  # 取得 electron 33.4.11 的 win32-x64 运行时
python scripts/build_dist.py # 产出 dist/HinomeAnnualReport/（约 268 MB）
npm start                    # 开发时直接跑源码（scripts/start.js 自动清除 ELECTRON_RUN_AS_NODE / NODE_OPTIONS）
```

`scripts/build_dist.py` 依赖 Windows（用 `ctypes` 改写 exe 图标资源），所以 CI 使用 `windows-latest`。
它会从 `node_modules/electron/dist` 复制运行时，精简 locales 与许可文件，再把应用代码和 `data/` 放进 `resources/app/`。

需要刷新摘录数据时，在有 `live-archive` 项目的机器上：

```bash
python scripts/build_quotes.py
# 或 QUOTES_SOURCE=/path/to/live-archive/dist/quotes.json python scripts/build_quotes.py
```

`data/quotes.json` 已随仓库提交，CI 不需要、也不会运行这个脚本。

## 发布 Release

工作流 `.github/workflows/release.yml` 有两种触发方式：

- **打 tag 推送**：`git tag v1.0.1 && git push origin v1.0.1` → 自动构建并发布同名 Release
- **手动触发**：GitHub → Actions → Build & Release → Run workflow，填版本号

流程：`npm ci` → `python scripts/build_dist.py` → `Compress-Archive` 生成
`HinomeAnnualReport-win-x64-<tag>.zip` → 上传为 artifact 并由 `softprops/action-gh-release` 发到 Release。
zip 顶层目录为 `HinomeAnnualReport/`，内含 exe、运行时 dll、locales 和 `resources/app/data/`。

## 推送到 GitHub

仓库已在本地初始化并完成首次提交（`main` 分支），只差远端：

```bash
git remote add origin <你的仓库地址>
git push -u origin main
git tag v1.0.0
git push origin v1.0.0   # 推送 tag 即触发 Actions 构建并发布 Release
```

## 注意

- **仓库可见性**：`data/` 下的离线数据包（全站 2026 弹幕/礼物等事件）和 `quotes.json`（大小姐逐字稿摘录）随仓库提交，如果仓库设为公开，任何人都能下载这些原始数据。不希望公开请使用**私有仓库**
- 不要提交 `node_modules/`、`dist/`、`data-old-*/`、`phone-*.json.gz`（已在 `.gitignore`）
- 报告口径：发过弹幕即视为参与该场直播，出勤与在场时长按整场计入；连续追播跳过未开播日
- 存档中的同传内容非官方翻译，仅按原文记录
- exe 未经代码签名，Windows SmartScreen 首次可能提示，选「更多信息 → 仍要运行」
- 数据与摘录仅用于粉丝自用，请勿二次分发原始数据

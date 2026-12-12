# Spine Preview

复刻 [chibi-gif-sp38](https://naganeko.itch.io/chibi-gif-sp38) 预览区的 Spine 3.8 动画预览工具：拖入一套 Spine 文件，即可播放、拖动时间轴、切换皮肤、缩放翻转、调整背景。

只保留“预览”能力，不包含参考站的 GIF/APNG/PSD 导出、滤镜、眼睛/眼镜调整、多骨架换装、GIF 边界计算等功能。

![demo texture](demo/demo.png)

## 快速开始

方式一：直接双击 `index.html`。所有依赖和内置示例都在本地，可离线使用。

方式二：本地起一个静态服务器（推荐，方便拖拽测试）：

```bash
node serve.mjs
# 打开 http://127.0.0.1:8080
```

## 支持的文件

一次加载**一套** Spine 3.8 文件：

| 类型 | 扩展名 |
| --- | --- |
| 骨架 | `.json`、`.json.txt`、`.skel`、`.skel.bytes`、`.skel.txt` |
| 图集 | `.atlas`、`.atlas.txt` |
| 纹理 | `.png`（支持 atlas 多页） |

- 拖拽到整页、点击「打开文件」、或直接拖入 `.zip` 均可。
- 同时存在 `.json` / `.skel` 时优先使用 `.json`；多套文件会提示并加载第一套。
- 只支持 **Spine 3.8**；Spine 4.x / 2.x 会明确提示不支持。

## 操作

- **Spine 记录（左侧栏）**：按加载时间列出已加载过的 Spine（最新的在最上面），当前项高亮；点击任意记录即可直接重新加载该 Spine，无需再次选择文件；铅笔修改显示名（只影响列表显示，实际名称不变）；垃圾桶移除非当前记录；左栏可收起。
- **播放条**：动画与皮肤下拉、时间轴拖动定位、播放/暂停、重播、循环、0.25×–2× 速度。
- **视图**：滚轮以光标为中心缩放、拖拽平移、双击适配；右上角工具条含缩放、适配、`1:1` 和「预乘」复选框。
- **骨架**：右侧「显示」面板中调整 25%–300% 显示缩放、水平翻转、重置姿势。
- **背景**：透明棋盘格或自定义颜色。
- **预乘**：右上角缩放工具条中的「预乘」复选框。勾选为预乘 Alpha（Spine 默认），取消为直通 / un-PMA；切换后自动重新加载当前文件。
- **快捷键提示**：位于预览区左下角（窄屏自动隐藏）。

> 「Spine 记录」会把每个成功加载的文件集（含纹理）保存到浏览器 `IndexedDB`，因此刷新/重开页面后仍可从记录直接切换（同一浏览器与访问地址）。显示名保存在 `localStorage`。当前 Spine 的记录不可删除；改名只影响列表显示，不会修改 Spine 文件里的实际名称。清除站点数据会同时清空这些记录。

### 快捷键

| 按键 | 功能 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `R` | 重播 |
| `F` | 适配当前姿势 |
| `L` | 循环开关 |
| `←` / `→` | 时间轴 ±0.1 秒（暂停） |

## 目录结构

```
index.html            页面结构
css/style.css         深色主题与响应式样式
js/spine-viewer.js    PixiJS / pixi-spine 加载、渲染、播放、相机
js/app.js             UI 绑定、拖拽 / ZIP、快捷键、toast
js/demo-assets.js     内置示例（由脚本生成）
demo/demo.*           内置示例原始文件（史莱姆 + 星星，3 个动画、2 个皮肤）
tools/gen-demo.mjs    生成示例 PNG / atlas / json 与 demo-assets.js
tools/pack.mjs        生成 dist/ 静态发布目录
serve.mjs             零依赖本地静态服务器
dist/                 打包产物（运行 node tools/pack.mjs 后生成）
vendor/               PixiJS 6.2.2、pixi-spine 3.8、JSZip 3.10.1、Spine 许可证
```

重新生成内置示例：

```bash
node tools/gen-demo.mjs
```

### 实现要点

- `pixi.js@6.2.2` + `@pixi-spine/all-3.8@3.0.16`（UMD，`PIXI.spine`）。
- 加载链路：`TextureAtlas` → `AtlasAttachmentLoader` → `SkeletonJson` / `SkeletonBinary` → `PIXI.spine.Spine`。
- 左侧「Spine 记录」把文件集 Blob 保存到 IndexedDB，显示名/折叠状态保存到 localStorage；点击记录直接复用已保存文件，不触发文件选择。
- 播放由自己的 ticker 驱动（`spine.autoUpdate = false`），便于精确控制暂停、定位和非循环收尾。
- 初始适配会采样 setup pose + 第一个动画的可见附件顶点，避免只按第 0 帧适配导致后期动画溢出；「适配」按钮按当前帧重新适配。
- Spine 3.8 的 `skeleton.flipX` setter 实现反转（`true` 实际设置 `scaleX = 1`），因此直接用 `skeleton.scaleX = -skeleton.scaleX` 翻转。
- 纹理默认按 Spine 标准的**预乘 Alpha** 上传。若你的 PNG 是直通 Alpha，出现黑边/发灰，可取消右上角工具条里的「预乘」复选框（切为直通）并重新加载。

## 打包与发布

本项目是纯静态站点，没有编译/构建步骤；发布时把运行文件放到任意静态服务器即可。「打包」只是复制运行所需文件到 `dist/` 并生成压缩包。

### 一键打包

在项目根目录执行：

```bash
node tools/pack.mjs
```

脚本会：

- 检查 `index.html`、`css/js`、`vendor`、内置 demo 等关键文件；
- 清空并重建 `dist/`；
- 复制 `index.html`、`css/`、`js/`、`vendor/`、`demo/`、`README.md`、`serve.mjs` 到 `dist/`；
- 不包含 `tools/`、`.zcode/` 等开发文件。

产物 `dist/index.html` 位于根目录，可直接部署，也可压缩上传。

手动打包（等价）：

```bash
# Git Bash
rm -rf dist && mkdir dist
cp -r index.html css js vendor demo README.md serve.mjs dist/
```

```powershell
# PowerShell
Remove-Item dist -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory dist | Out-Null
Copy-Item index.html,css,js,vendor,demo,README.md,serve.mjs dist -Recurse
```

### 本地验证打包结果

```bash
cd dist
node serve.mjs
# 打开 http://127.0.0.1:8080
```

逐项确认：内置示例播放、打开/拖拽文件、ZIP 导入、动画/皮肤、缩放翻转、Spine 记录点击切换、刷新后记录恢复。

### 生成发布压缩包

```powershell
# PowerShell：把 dist 的内容放在 zip 根目录
Compress-Archive -Path dist\* -DestinationPath spine-preview.zip -Force
```

```bash
# Git Bash（需要 zip）
(cd dist && zip -r ../spine-preview.zip .)
```

> 压缩包根目录必须直接是 `index.html`、`css/`、`js/` 等，不要再套一层 `dist/`。

### 部署

- **Netlify / Vercel / Cloudflare Pages**：上传或拖拽 `dist/`；无构建命令，发布目录填 `dist`（或直接部署已打包内容）。记录/显示名按域名隔离，部署后是全新的浏览器存储。
- **GitHub Pages**：把 `dist/` 内容推到 `gh-pages` 分支（或仓库的 Pages 目录）。资源都是相对路径，可以部署在子路径；没有以下划线开头的资源，不需要 `.nojekyll`。
- **itch.io（HTML5）**：上传上面的 zip，入口文件 `index.html` 在 zip 根目录；建议嵌入尺寸约 1280×800，页面是响应式的。itch 的 iframe 可能受浏览器第三方存储策略影响；如果发现「Spine 记录」不能持久化，建议改用独立 HTTPS 域名。
- **自有服务器（nginx / Apache）**：把 `dist/` 放到站点根目录即可。建议 `index.html` 不缓存、静态资源短缓存；更新版本时给资源加 `?v=...` 或保持 `no-cache`：

```nginx
location = /index.html {
  add_header Cache-Control "no-cache";
}
location ~* \.(js|css|png|json|atlas)$ {
  add_header Cache-Control "public, max-age=86400";
}
```

- **直接双击** `index.html` 也能运行；但 `IndexedDB/localStorage` 在 `file://` 下的行为因浏览器而异，记录持久化建议通过 HTTP(S) 访问。
- 应用不需要后端、数据库或环境变量；不会把用户文件上传到服务器，所有解析都在浏览器本地完成。

### 发布前检查清单

- [ ] 如果改过内置示例，先运行 `node tools/gen-demo.mjs`，确认 `js/demo-assets.js` 与 `demo/demo.*` 是最新的。
- [ ] 清理 `demo/`：不要把自己的私有、未授权或体积过大的 Spine 测试资源打进发布包（内置示例只需要 `demo/demo.json/.atlas/.png`）。
- [ ] 运行 `node tools/pack.mjs`，确认脚本没有报「缺少必要文件」。
- [ ] `cd dist && node serve.mjs` 本地验证一遍。
- [ ] 确认 `vendor/SPINE-LICENSE` 和 vendor 文件里的版权头没有被删除。
- [ ] 确认压缩包根目录是 `index.html`，且没有包含 `.zcode/`、`tools/`、测试压缩包等。
- [ ] 线上用 HTTPS 打开，测试文件选择/拖拽、ZIP、记录刷新后恢复、窄屏布局。
- [ ] 如果部署在 itch.io / iframe 中，额外确认浏览器允许该 iframe 使用 IndexedDB/localStorage。

### 版本更新

项目没有构建版本号注入；建议在发布时：

- 用 Git tag / Release 记录版本（例如 `v0.2.0`）；
- 更新 README 顶部的说明或发布日志；
- 修改 `index.html` 中静态资源的查询参数（如 `css/style.css?v=20261212`），或让服务器对 `index.html` 使用 `no-cache`，避免用户拿到旧缓存；
- 重新执行 `node tools/pack.mjs` 并上传新的 `dist/`。

### 数据与许可

- 「Spine 记录」的文件集保存在用户浏览器的 IndexedDB，显示名和折叠状态保存在 localStorage；只在本机浏览器中，不会上传。
- `vendor/` 中的 PixiJS、JSZip 为 MIT；pixi-spine 含 **Spine Runtimes License**（见 `vendor/SPINE-LICENSE`）。公开部署时请确保你拥有相应的 Spine 使用授权，并且不要分发你无权使用的 Spine 数据。
- 内置 `demo/` 资源由 `tools/gen-demo.mjs` 生成；参考站致谢见文末。

## 注意事项

- 仅 Spine 3.8，单骨架预览；不支持导出 GIF/APNG/PSD/ZIP 或拼装多套骨架。
- `.skel` 二进制路径已实现，但开发时主要用 JSON 资源验证；如遇特殊二进制请反馈具体文件。
- 需要支持 WebGL 的现代浏览器。
- 内置示例 `demo.*` 由本项目脚本生成；如需发布，请清理 `demo/` 中的私人/测试 Spine 资源。

## 致谢与许可证

- 参考与灵感：[chibi-gif-sp38](https://naganeko.itch.io/chibi-gif-sp38) by naganeko / Chibi Club, The。
- [PixiJS](https://pixijs.com/) — MIT。
- [pixi-spine / @pixi-spine/all-3.8](https://github.com/pixijs/pixi-spine) — MIT + **Spine Runtimes License**（见 `vendor/SPINE-LICENSE`）。使用 Spine 运行时需要遵守 Esoteric Software 的 Spine Runtimes License，通常要求你拥有合法的 Spine 编辑器授权。
- [JSZip](https://stuk.github.io/jszip/) — MIT。

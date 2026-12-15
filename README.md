# 本地图片压缩工具（Web PWA + Chrome / Ego 浏览器扩展）

一款 **100% 本地离线、零外部依赖、零构建** 的纯前端图片压缩工具，既可作为 **Web / iPhone PWA** 直接打开并离线使用，也可作为 **Chrome / Ego Manifest V3 浏览器扩展** 加载。所有图片仅在设备本地 Canvas 中处理，不上传服务器，适合处理证件照、扫描件、表格截图与日常图片。

- **线上访问（手机 / 电脑直开，支持断网离线）**：https://fengguanghuai.github.io/image-compressor-ext/

## 核心特性

- **100% 本地离线**：图片全程在浏览器本地 Canvas 处理，不上传任何服务器；扩展端 `manifest.json` 不申请多余权限与 `host_permissions`。
- **优先保清晰度**：从原图 100% 分辨率开始阶梯缩放，并在每个分辨率下对 JPEG 质量（`0.45 ~ 0.92`，极端小体积兜底至 `0.25`）二分查找，在严格不超过 `Math.floor(targetKB * 985)` 字节的前提下保留最高清晰度。
- **PWA 离线缓存**：通过 `manifest.webmanifest` + `sw.js` 缓存全部核心静态资源，首次打开后即可断网使用（在 `chrome-extension:` 协议下自动跳过 Service Worker 注册，完全兼容浏览器扩展）。
- **iPhone / 移动端触屏优化**：
  - 适配全面屏安全区（`safe-area-inset-*`）、单列布局、大尺寸触控按钮（≥ 44px）及防自动放大输入框（≥ 16px）。
  - 支持 **Web Share API**：在 iPhone / 移动端点击「保存 / 分享」或「批量保存到相册」即可直接调起系统分享面板并点击「存储图像」存入相册；不支持时自动回退为常规下载。
  - 放大预览弹窗支持 1:1 原图查看、旋转 90° 以及长按图片保存到相册。
- **电脑端便捷交互**：点击扩展图标自动打开（或聚焦已打开的）独立工具页，支持多图拖拽、点击多选、剪贴板粘贴（`Cmd / Ctrl + V`）。

## iPhone / 移动端使用方式（Safari + PWA）

1. 在 iPhone Safari 中打开：https://fengguanghuai.github.io/image-compressor-ext/
2. （推荐）点击底部工具栏的 **分享** 按钮（□↑）→ 选择 **添加到主屏幕** → 点击 **添加**，即可像原生 App 一样全屏离线使用。
3. 选择目标体积上限（默认 `150 KB`，支持 `100 / 150 / 200 / 500 KB` 快捷预设或 `20 ~ 5000 KB` 自定义），点击虚线框从相册选择或拍摄图片，自动完成压缩。
4. 点击 **保存 / 分享** 或 **批量保存到相册**，在系统分享面板中选择 **存储图像** 即可直接保存到系统相册；也可点击缩略图放大预览并长按图片保存。

## 电脑端安装方式（Ego 浏览器 / Chrome 扩展）

1. 克隆或下载本项目到本地。
2. 打开浏览器扩展管理页：在地址栏输入 `chrome://extensions/` 并回车。
3. 打开右上角的 **开发者模式** 开关。
4. 点击左上角 **加载已解压的扩展程序**，选择本项目目录（包含 `manifest.json` 的文件夹）。
5. 在浏览器工具栏中点击拼图图标，将 **本地图片压缩工具** 固定（Pin）到工具栏，随时一键打开独立离线工具页。

## 目录结构

```text
image-compressor-ext/
├── index.html            # 统一工具页入口（兼容 Web PWA 与浏览器扩展）
├── styles.css            # 响应式与移动端触屏样式
├── compressor.js         # 纯前端 Canvas 清晰度优先压缩引擎
├── app.js                # 交互逻辑（拖拽/粘贴/预览/旋转/分享/下载/SW 注册）
├── manifest.webmanifest  # PWA 应用清单（相对路径，适配子路径部署）
├── sw.js                 # Service Worker 离线缓存（缓存优先 + 网络更新）
├── manifest.json         # Chrome / Ego Manifest V3 扩展配置（最小权限）
├── background.js         # 点击扩展图标打开/聚焦 index.html
├── icons/                # 16 / 48 / 128 / 180 / 512 px 图标
└── README.md
```

# Show Tab Overview：Firefox 标签页概览扩展

[English](README.md) | 简体中文

在 Firefox 工具栏弹窗（Toolbar Popup）中提供 **显示标签页概览（Show Tab Overview）** 功能，无需额外占用标签页。

## 界面预览

| 浅色模式与悬停提示 | 深色模式与右键菜单 |
| :---: | :---: |
| ![浅色模式与悬停提示](amo-screenshots/01-light-overview.png) | ![深色模式与右键菜单](amo-screenshots/02-dark-context-menu.png) |

| 实时搜索过滤 | 设置与快捷键一览 |
| :---: | :---: |
| ![实时搜索过滤](amo-screenshots/04-search.png) | ![设置与快捷键一览](amo-screenshots/03-settings.png) |

## 核心特性

- **纯工具栏弹窗（Toolbar Popup）**：单击工具栏图标或通过自定义键盘快捷键立即弹出，不占用新标签页。
- **打开即抓最新画面（无感省电模式）**：
  - 仅对当前已打开的非隐私标签页维护轻量缩略图缓存，标签页关闭或跳转后自动清除磁盘残留，无需手动清理；
  - 每次打开弹窗时立即为所有可见标签页抓取当前最新画面（基于 Firefox `tabs.captureTab` 并配合 `scale` 轻量化缩放）；
  - 弹窗打开期间，若有可见标签页完成加载则自动重抓，无多余定时轮询，开箱即用。
- **自动跟随系统浅色 / 深色模式**：默认通过 `prefers-color-scheme` 自动切换浅色 / 深色主题（工具栏图标通过 `theme_icons` 同步自适应），亦可在设置中手动指定。
- **音频播放提示与一键静音**：正在播放音频的标签页会在卡片右下角显示 Firefox 原生风格的动态声波喇叭徽章（附柔和蓝光呼吸光晕），单击即可直接静音或取消静音（不关闭弹窗）；已静音标签页保持可见以便再次恢复。
- **悬停显示标题与网址**：鼠标在标签页卡片上停留时，自动弹出原生风格提示框，完整展示页面标题与网址。
- **拖拽排序与右键菜单**：按住标签页卡片拖动即可平滑调整位置，松手后实时同步 Firefox 标签栏的实际顺序（支持边缘自动滚动与按 `Esc` 取消拖拽）；右键单击卡片按 Firefox 原生顺序提供「在右侧新建标签页、刷新、静音、固定、卸载、克隆、关闭」等完整操作；存在固定标签页时将自动分区并以虚线隔开，亦支持直接跨虚线拖拽来固定或取消固定。
- **新建标签页入口**：提供顶部 `+` 按钮与网格末尾「新建标签页」卡片双入口，亦支持按 `N` 键快速新建。
- **与浏览器一致的圆角体系**：遵循 Firefox Proton 同心圆角规范（控件 8px、卡片 10px、胶囊按钮 999px）。
- **自定义网格列数**：在设置中支持 **3 / 4 / 5 列**（默认 4 列）。
- **多语言支持（英 / 中）**：默认英文（`en`），内置简体中文（`zh_CN`）语言包，自动跟随 Firefox 浏览器界面语言切换。
- **自定义键盘快捷键**：支持在设置页中查看完整快捷键说明，并直达 `about:addons` 自定义全局呼出快捷键。

## 安装与调试

### 1. 从 Firefox 官方扩展商店安装
直接前往 Mozilla Add-ons（AMO）商店页面一键安装：
- https://addons.mozilla.org/firefox/addon/show-tab-overview/

### 2. 本地临时载入调试
1. 在 Firefox 地址栏输入 `about:debugging#/runtime/this-firefox` 并按回车键。
2. 单击 **「临时载入附加组件…」**（Load Temporary Add-on…）。
3. 选择本项目目录下的 `manifest.json`（或 `dist/show-tab-overview-1.0.1.xpi`）。
4. 单击工具栏中的四宫格图标或使用自定义键盘快捷键即可使用。

### 3. 打包为 `.xpi`
在项目目录中运行：
```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```
生成的安装包位于 `dist/show-tab-overview-1.0.1.xpi`。

> **提示**：正式版 Firefox 永久安装需使用 Mozilla AMO 签名后的安装包；在 Firefox Developer Edition / Nightly 中，也可将 `xpinstall.signatures.required` 设为 `false` 后直接拖入未签名 `.xpi` 安装。

## 键盘快捷键一览

| 快捷键 / 操作 | 功能 |
| --- | --- |
| 自定义键盘快捷键 | 全局呼出标签页概览弹窗 |
| `↑` `↓` `←` `→` | 使用方向键选择标签页 |
| `Enter` / `Space` | 切换到选中的标签页 |
| `M` | 静音 / 取消静音当前选中的标签页 |
| `P` | 固定 / 取消固定当前选中的标签页 |
| `N` / `+` | 新建标签页 |
| `Delete` / `Backspace` | 关闭当前选中的标签页 |
| `Esc` | 清除搜索词或关闭弹窗 |
| 鼠标中键单击卡片 | 直接关闭对应标签页 |
| 鼠标右键单击卡片 | 打开标签页右键菜单 |

<div align="center">

<img src="icons/icon.svg" width="72" height="72" alt="Show Tab Overview">

# Show Tab Overview

在 Firefox 工具栏弹窗中直观浏览与管理所有标签页，无需额外占用标签页。

[English](README.md) | 简体中文

</div>

## 界面预览

<p align="center">
  <img src="amo-screenshots/01-light-overview.png" width="48.5%" alt="浅色模式与悬停提示">
  <img src="amo-screenshots/02-dark-context-menu.png" width="48.5%" alt="深色模式与右键菜单">
</p>
<p align="center">
  <img src="amo-screenshots/04-search.png" width="48.5%" alt="实时搜索过滤">
  <img src="amo-screenshots/03-settings.png" width="48.5%" alt="设置与快捷键一览">
</p>

## 核心特性

- **纯工具栏弹窗**：单击工具栏图标或按下快捷键（默认 `Alt+G`，可自定义）即刻弹出，不占用标签页。
- **打开即抓最新画面（轻量省电）**：
  - 每次打开弹窗时立即为可见标签页抓取最新缩略图，页面加载完成自动重抓，无后台定时轮询；
  - 缓存仅保留当前已打开的非隐私标签页，关闭或跳转后自动清理，隐私标签页绝不落盘。
- **外观与强调色自定义**：支持跟随系统 / 浅色 / 深色模式；工具栏图标自动适配当前 Firefox 主题，弹窗强调色可在设置中自由选择 **跟随主题**、**Nova 紫** 或 **Proton 蓝**。
- **音频提示与一键静音**：播放音频的标签页右下角显示 Firefox 风格动态声波喇叭徽章（附柔和主题色呼吸光晕），单击即可直接静音或取消静音且不关闭弹窗。
- **拖拽排序与固定分区**：拖动卡片即可平滑调整 Firefox 标签栏顺序（支持边缘自动滚动与按 `Esc` 取消）；存在固定标签页时自动以虚线分区，支持跨虚线拖拽固定或取消固定。
- **原生顺序右键菜单与悬停提示**：右键卡片提供「在右侧新建标签页、刷新、静音、固定、卸载、克隆、关闭」完整菜单；鼠标悬停显示完整标题与网址。
- **实时搜索与自定义网格**：支持实时过滤标签页、在设置中切换 **3 / 4 / 5 列**（默认 4 列），并提供顶部 `+`、网格末尾卡片及 `N` 键快速新建标签页。
- **中英文原生体验**：内置英文（`en`）与简体中文（`zh_CN`）自动跟随浏览器语言，采用与 Firefox 一致的同心圆角设计。

## 安装方式

<a href="https://addons.mozilla.org/firefox/addon/show-tab-overview/">
  <img src="icons/get-the-addon.svg" width="172" height="60" alt="Get the Add-on for Firefox">
</a>

## 键盘快捷键与操作

| 快捷键 / 操作 | 功能 |
| --- | --- |
| `Alt+G` *（可在 `about:addons` 中自定义）* | 全局呼出标签页概览弹窗 |
| `↑` `↓` `←` `→` | 使用方向键选择标签页 |
| `Enter` / `Space` | 切换到选中的标签页 |
| `M` | 静音 / 取消静音当前选中的标签页 |
| `P` | 固定 / 取消固定当前选中的标签页 |
| `N` / `+` | 新建标签页 |
| `Delete` / `Backspace` | 关闭当前选中的标签页 |
| `Esc` | 清除搜索词或关闭弹窗 |
| 鼠标中键单击卡片 | 直接关闭对应标签页 |
| 鼠标右键单击卡片 | 打开标签页右键菜单 |

## 开源协议

基于 [MIT License](LICENSE) 开源。`firefox-icons.js` 中的 Firefox 原生图标路径取自 Mozilla Firefox 源码，遵循 [MPL-2.0 协议](https://www.mozilla.org/en-US/MPL/2.0/)。

# Show Tab Overview

English | [简体中文](README.zh-CN.md)

A Firefox browser extension that displays a visual tab overview inside a toolbar popup—no extra tab required.

## Screenshots

| Light Theme & Hover Tooltip | Dark Theme & Context Menu |
| :---: | :---: |
| ![Light Theme & Hover Tooltip](amo-screenshots/01-light-overview.png) | ![Dark Theme & Context Menu](amo-screenshots/02-dark-context-menu.png) |

| Instant Search | Settings & Shortcuts |
| :---: | :---: |
| ![Instant Search](amo-screenshots/04-search.png) | ![Settings & Shortcuts](amo-screenshots/03-settings.png) |

## Features

- **Toolbar Popup**: Opens via the toolbar button or a customizable keyboard shortcut without taking up a tab.
- **Fresh On-Open Previews**:
  - Maintains a lightweight thumbnail cache scoped strictly to currently open non-private tabs; closed or navigated-away tabs are automatically pruned from disk cache.
  - Captures up-to-date thumbnails of visible tabs as soon as the popup opens (using Firefox's `tabs.captureTab` with adaptive `scale`), and re-captures automatically when a visible tab finishes loading—no background polling.
- **Automatic Light / Dark Theme**: Follows the system `prefers-color-scheme` by default (including adaptive toolbar icons via `theme_icons`), with optional manual Light / Dark override in Settings.
- **Audio Indicator & One-Click Mute**: Audible tabs show a Firefox-style speaker badge with animated sound waves and a subtle blue breathing glow in the bottom-right corner; click to mute or unmute without closing the popup.
- **Hover Tooltip**: Hovering over a tab card displays its full title and URL in a native-style tooltip.
- **Drag-to-Reorder & Context Menu**:
  - Drag any tab card to reorder it smoothly and sync the real tab bar order in Firefox (with edge auto-scroll and `Esc` to cancel).
  - Pinned tabs are grouped at the top and separated by a dashed divider; drag tabs across the divider to pin or unpin them.
  - Right-click any card for a native-order menu: New Tab to Right, Reload Tab, Mute/Unmute Tab, Pin/Unpin Tab, Unload Tab, Duplicate Tab (stays in overview), and Close Tab.
- **New Tab Access**: Quick `+` button in the toolbar, a New Tab card at the end of the grid, and the `N` keyboard shortcut.
- **Browser-Matched Styling**: Concentric rounded corners aligned with Firefox Proton (`8px` controls, `10px` cards, `999px` badges).
- **Customizable Grid Columns**: Choose **3, 4, or 5 columns** in Settings (default: 4 columns).
- **Localization**: Built-in English (`en`, default) and Simplified Chinese (`zh_CN`), switching automatically with your Firefox UI language.
- **Customizable Keyboard Shortcut**: View all shortcuts inside Settings, with a direct link to `about:addons` to customize the global shortcut.

## Installation & Development

### 1. Install from Firefox Add-ons
Install directly from Mozilla Add-ons (AMO):
- https://addons.mozilla.org/firefox/addon/show-tab-overview/

### 2. Load Temporarily for Development
1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…**.
3. Select `manifest.json` in this directory (or `dist/show-tab-overview-1.0.1.xpi`).
4. Click the toolbar icon or use your customizable keyboard shortcut to open the overview.

### 3. Package as `.xpi`
Run in the project directory:
```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```
The packaged add-on is output to `dist/show-tab-overview-1.0.1.xpi`.

> **Note**: Installing an `.xpi` permanently in release Firefox requires a Mozilla-signed package from AMO. In Firefox Developer Edition or Nightly, you can also install an unsigned `.xpi` directly after setting `xpinstall.signatures.required` to `false`.

## Keyboard Shortcuts & Controls

| Shortcut / Action | Description |
| --- | --- |
| Custom keyboard shortcut | Open Tab Overview popup |
| `↑` `↓` `←` `→` | Navigate between tabs |
| `Enter` / `Space` | Switch to the selected tab |
| `M` | Mute / unmute the selected tab |
| `P` | Pin / unpin the selected tab |
| `N` / `+` | Open a new tab |
| `Delete` / `Backspace` | Close the selected tab |
| `Esc` | Clear search query or close popup |
| Middle-click a card | Close that tab |
| Right-click a card | Open tab context menu |

<div align="center">

<img src="icons/icon.svg" width="72" height="72" alt="Show Tab Overview">

# Show Tab Overview

A clean visual tab overview inside a Firefox toolbar popup — no extra tab required.

English | [简体中文](README.zh-CN.md)

</div>

## Screenshots

<p align="center">
  <img src="amo-screenshots/01-light-overview.png" width="48.5%" alt="Light Theme & Hover Tooltip">
  <img src="amo-screenshots/02-dark-context-menu.png" width="48.5%" alt="Dark Theme & Context Menu">
</p>
<p align="center">
  <img src="amo-screenshots/04-search.png" width="48.5%" alt="Instant Search">
  <img src="amo-screenshots/03-settings.png" width="48.5%" alt="Settings & Shortcuts">
</p>

## Features

- **Pure Toolbar Popup**: Opens instantly via the toolbar icon or keyboard shortcut (`Alt+G` by default) without occupying a tab.
- **Fresh, Lightweight Previews**:
  - Captures up-to-date thumbnails of visible tabs as soon as the popup opens and refreshes automatically when a visible tab finishes loading — no background polling.
  - Keeps thumbnail cache strictly scoped to currently open non-private tabs; closed or navigated-away tabs are pruned automatically, and private tabs are never saved to disk.
- **Theme & Accent Customization**: Follows System / Light / Dark mode, adapts the toolbar icon to your active Firefox theme, and lets you choose between **Follow Theme**, **Nova Violet**, or **Proton Blue** for the popup accent color in Settings.
- **Audio Controls**: Audible tabs display an animated Firefox-style speaker badge with a subtle theme-matched breathing glow; click to mute or unmute without closing the popup.
- **Drag-to-Reorder & Pin Zones**: Drag cards smoothly to reorder tabs in Firefox (with edge auto-scroll and `Esc` to cancel). Pinned tabs are grouped above a dashed divider — drag across it to pin or unpin.
- **Native-Order Context Menu & Hover Tooltip**: Right-click any card for New Tab to Right, Reload, Mute/Unmute, Pin/Unpin, Unload, Duplicate, and Close; hover to preview the full title and URL.
- **Instant Search & Customizable Grid**: Filter open tabs in real time, switch between **3, 4, or 5 columns** in Settings, and open new tabs via `+`, the end-of-grid card, or `N`.
- **Localized & Native Feel**: Built-in English (`en`) and Simplified Chinese (`zh_CN`) matching your Firefox UI language, styled with concentric rounded corners aligned with Firefox.

## Installation

<a href="https://addons.mozilla.org/firefox/addon/show-tab-overview/">
  <img src="icons/get-the-addon.svg" width="172" height="60" alt="Get the Add-on for Firefox">
</a>

## Keyboard Shortcuts & Controls

| Shortcut / Action | Description |
| --- | --- |
| `Alt+G` *(customizable in `about:addons`)* | Open Tab Overview popup |
| `↑` `↓` `←` `→` | Navigate between tabs |
| `Enter` / `Space` | Switch to the selected tab |
| `M` | Mute / unmute the selected tab |
| `P` | Pin / unpin the selected tab |
| `N` / `+` | Open a new tab |
| `Delete` / `Backspace` | Close the selected tab |
| `Esc` | Clear search query or close popup |
| Middle-click a card | Close that tab |
| Right-click a card | Open tab context menu |

## License

Released under the [MIT License](LICENSE). Native Firefox icon paths in `firefox-icons.js` are sourced from Mozilla Firefox under the [MPL-2.0 License](https://www.mozilla.org/en-US/MPL/2.0/).

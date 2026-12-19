'use strict';

/**
 * Show Tab Overview — Background Thumbnail & Cache Manager
 *
 * - Primary cache keyed by tabId in memory (accurate for SPAs & duplicate URLs)
 * - Incremental per-URL disk fallback cache (`thumb:<url>`) strictly scoped to open non-private tabs
 * - Auto-prunes closed tabs, navigated-away URLs, and never persists private tabs
 */

const THUMB_PREFIX = 'thumb:';

const tabCache = new Map(); // tabId -> { dataUrl, url, ts }
const urlCache = new Map(); // url -> dataUrl (open non-incognito tabs only)

const dirtyUrls = new Set(); // URLs pending incremental write to storage.local
const deletedUrls = new Set(); // URLs pending incremental removal from storage.local
const redactedInternalKeys = new Set(); // Internal pages whose capture is locked to ~300px blur by Firefox
const pendingTimers = new Map(); // tabId -> timeoutId
let flushTimer = null;
let pruneTimer = null;

// Restore per-URL thumbnails on startup (and migrate/clean legacy bulk key if present)
browser.storage.local
  .get(null)
  .then((all) => {
    if (!all || typeof all !== 'object') return;

    const staleInternalKeys = [];
    const needsInternalCleanup = !all.aboutThumbCleanupV1;
    const needsExtensionCleanup = !all.extensionThumbCleanupV1;

    for (const [key, val] of Object.entries(all)) {
      if (key.startsWith(THUMB_PREFIX) && typeof val === 'string' && val.startsWith('data:image/')) {
        const url = key.slice(THUMB_PREFIX.length);
        const lower = url.toLowerCase();
        if (
          (needsInternalCleanup && isInProcessInternalUrl(url)) ||
          (needsExtensionCleanup && lower.startsWith('moz-extension:'))
        ) {
          staleInternalKeys.push(key);
          continue;
        }
        urlCache.set(url, val);
      }
    }

    if (needsInternalCleanup || needsExtensionCleanup) {
      if (staleInternalKeys.length > 0) {
        browser.storage.local.remove(staleInternalKeys).catch(() => {});
      }
      const cleanupFlags = {};
      if (needsInternalCleanup) cleanupFlags.aboutThumbCleanupV1 = true;
      if (needsExtensionCleanup) cleanupFlags.extensionThumbCleanupV1 = true;
      browser.storage.local.set(cleanupFlags).catch(() => {});
    }

    // One-time cleanup of legacy bulk key
    if (all.urlThumbCache && typeof all.urlThumbCache === 'object') {
      for (const [url, dataUrl] of Object.entries(all.urlThumbCache)) {
        if (!urlCache.has(url) && typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
          urlCache.set(url, dataUrl);
          dirtyUrls.add(url);
        }
      }
      browser.storage.local.remove('urlThumbCache').catch(() => {});
      scheduleFlush(1000);
    }

    schedulePrune(2500);
  })
  .catch(() => {});

const OWN_EXTENSION_PREFIX = (() => {
  try {
    return browser.runtime && typeof browser.runtime.getURL === 'function' ? browser.runtime.getURL('') : '';
  } catch (_) {
    return '';
  }
})();

const NON_PERSISTABLE_ABOUT_PREFIXES = [
  'about:blank',
  'about:privatebrowsing',
  'about:logins',
  'about:certificate',
];

function isExternalExtensionUrl(url) {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (!lower.startsWith('moz-extension:')) return false;
  return !(OWN_EXTENSION_PREFIX && lower.startsWith(OWN_EXTENSION_PREFIX.toLowerCase()));
}

function canCaptureUrl(url) {
  if (!url) return false;
  if (url.startsWith('javascript:')) return false;
  if (isExternalExtensionUrl(url)) return false;
  return true;
}

function canPersistUrl(url) {
  if (!canCaptureUrl(url)) return false;
  const lower = url.toLowerCase();
  return !NON_PERSISTABLE_ABOUT_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(prefix + '?') || lower.startsWith(prefix + '#')
  );
}

function isSameCacheOrigin(urlA, urlB) {
  if (!urlA || !urlB) return false;
  if (urlA === urlB) return true;
  try {
    const a = new URL(urlA);
    const b = new URL(urlB);
    if (a.protocol !== b.protocol) return false;
    if (a.protocol === 'about:') {
      return a.pathname === b.pathname;
    }
    if (a.protocol === 'moz-extension:') {
      return Boolean(a.host) && a.host === b.host;
    }
    return a.origin !== 'null' && a.origin === b.origin;
  } catch (_) {
    return false;
  }
}

function isInProcessInternalUrl(url) {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (
    lower.startsWith('moz-extension:') ||
    lower.startsWith('chrome:') ||
    lower.startsWith('resource:')
  ) {
    return true;
  }
  if (!lower.startsWith('about:')) return false;
  // about:newtab and about:home run in the remote privilegedabout process and scale cleanly
  return !(
    lower === 'about:newtab' ||
    lower.startsWith('about:newtab?') ||
    lower.startsWith('about:newtab#') ||
    lower === 'about:home' ||
    lower.startsWith('about:home?') ||
    lower.startsWith('about:home#')
  );
}

function getInternalPageKey(url) {
  if (!url) return '';
  const lower = url.toLowerCase();
  if (lower.startsWith('about:')) {
    const match = lower.match(/^about:[a-z0-9-]+/);
    return match ? match[0] : 'about:';
  }
  if (lower.startsWith('moz-extension:')) {
    const match = lower.match(/^moz-extension:\/\/[^/?#]+/);
    return match ? match[0] : lower.split(/[?#]/)[0];
  }
  if (lower.startsWith('chrome:') || lower.startsWith('resource:')) {
    return lower.split(/[?#]/)[0];
  }
  return '';
}

function isRedactedCapture(img, tab, scale = 1) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h || w < 120 || h < 80) return true;
  if (tab && tab.width > 0) {
    const expectedW = tab.width * scale;
    // Firefox locks restricted/internal captures (about:, moz-extension:, etc.) to ~300px wide blurred bitmaps
    if (w <= 320 && expectedW >= 420 && w < expectedW * 0.65) {
      return true;
    }
  }
  return false;
}

function loadImageFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode captured image'));
    img.src = dataUrl;
  });
}

function downscaleImageToJpeg(img, maxWidth, quality = 0.76) {
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;
  if (!srcW || !srcH) return null;
  const ratio = srcW > maxWidth ? maxWidth / srcW : 1;
  const dstW = Math.max(1, Math.round(srcW * ratio));
  const dstH = Math.max(1, Math.round(srcH * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, dstW, dstH);
  return canvas.toDataURL('image/jpeg', quality);
}

async function captureTabRaw(tab, captureOptions) {
  try {
    return await browser.tabs.captureTab(tab.id, captureOptions);
  } catch (err) {
    if (tab.active && typeof browser.tabs.captureVisibleTab === 'function') {
      return await browser.tabs.captureVisibleTab(tab.windowId, captureOptions);
    }
    throw err;
  }
}

async function captureInProcessTab(tab, options) {
  const pageKey = getInternalPageKey(tab.url);
  if (pageKey && redactedInternalKeys.has(pageKey)) {
    return null;
  }

  const quality = (options && options.quality ? options.quality : 74) / 100;
  const targetScale = options && options.scale ? options.scale : 0.4;
  const maxWidth = Math.max(360, Math.round(640 * (targetScale / 0.45)));

  try {
    const rawUrl = await captureTabRaw(tab, { format: 'jpeg', quality: 86, scale: 1 });
    if (!rawUrl || !rawUrl.startsWith('data:image/')) return null;
    const img = await loadImageFromDataUrl(rawUrl);

    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h || w < 120 || h < 80) {
      return null;
    }

    let redacted = isRedactedCapture(img, tab, 1);
    const hasTabWidth = Boolean(tab && tab.width > 0);
    if (!redacted && (w <= 320 || (hasTabWidth && w < tab.width * 0.85))) {
      // Tiebreaker for narrow windows or DPR-scaled redacted bitmaps:
      // real pages scale up at scale: 2, while redacted captures stay locked to a small fixed width
      const raw2 = await captureTabRaw(tab, { format: 'jpeg', quality: 86, scale: 2 });
      if (raw2 && raw2.startsWith('data:image/')) {
        const img2 = await loadImageFromDataUrl(raw2);
        redacted =
          img2.naturalWidth <= 320 ||
          img2.naturalWidth < w * 1.4 ||
          (hasTabWidth && img2.naturalWidth < tab.width * 1.4);
      }
    }

    if (redacted) {
      if (pageKey && tab.status === 'complete') {
        redactedInternalKeys.add(pageKey);
      }
      tabCache.delete(tab.id);
      if (tab.url && urlCache.has(tab.url)) {
        urlCache.delete(tab.url);
        dirtyUrls.delete(tab.url);
        deletedUrls.add(tab.url);
        scheduleFlush(200);
      }
      return null;
    }

    return downscaleImageToJpeg(img, maxWidth, quality) || rawUrl;
  } catch (_) {
    return null;
  }
}

async function captureTabImage(tab, options) {
  if (isInProcessInternalUrl(tab.url)) {
    return captureInProcessTab(tab, options);
  }
  return captureTabRaw(tab, options);
}

function scheduleFlush(delayMs = 1200) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;

    if (dirtyUrls.size > 0) {
      const patch = {};
      for (const url of dirtyUrls) {
        const dataUrl = urlCache.get(url);
        if (dataUrl) patch[THUMB_PREFIX + url] = dataUrl;
      }
      dirtyUrls.clear();
      if (Object.keys(patch).length > 0) {
        browser.storage.local.set(patch).catch(() => {});
      }
    }

    if (deletedUrls.size > 0) {
      const keysToRemove = [];
      for (const url of deletedUrls) {
        if (!urlCache.has(url)) {
          keysToRemove.push(THUMB_PREFIX + url);
        }
      }
      deletedUrls.clear();
      if (keysToRemove.length > 0) {
        browser.storage.local.remove(keysToRemove).catch(() => {});
      }
    }
  }, delayMs);
}

function schedulePrune(delayMs = 400) {
  clearTimeout(pruneTimer);
  pruneTimer = setTimeout(async () => {
    pruneTimer = null;
    try {
      const tabs = await browser.tabs.query({});
      const aliveIds = new Set();
      const aliveUrls = new Set();

      for (const tab of tabs) {
        aliveIds.add(tab.id);
        if (!tab.incognito && tab.url && canPersistUrl(tab.url)) {
          aliveUrls.add(tab.url);
        }
      }

      for (const id of tabCache.keys()) {
        if (!aliveIds.has(id)) tabCache.delete(id);
      }

      let removedAny = false;
      for (const url of urlCache.keys()) {
        if (!aliveUrls.has(url)) {
          urlCache.delete(url);
          dirtyUrls.delete(url);
          deletedUrls.add(url);
          removedAny = true;
        }
      }

      if (removedAny) {
        scheduleFlush(300);
      }
    } catch (_) {}
  }, delayMs);
}

function updateCache(tabId, url, dataUrl, incognito = false) {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
  if (typeof tabId === 'number') {
    tabCache.set(tabId, { dataUrl, url: url || '', ts: Date.now() });
  }
  if (!incognito && url && canPersistUrl(url)) {
    const prev = urlCache.get(url);
    if (prev !== dataUrl) {
      urlCache.set(url, dataUrl);
      deletedUrls.delete(url);
      dirtyUrls.add(url);
      scheduleFlush();
    }
  }
}

function scheduleBgCapture(tabId, delayMs = 450) {
  if (pendingTimers.has(tabId)) {
    clearTimeout(pendingTimers.get(tabId));
  }
  const timerId = setTimeout(async () => {
    pendingTimers.delete(tabId);
    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab || tab.discarded || !canCaptureUrl(tab.url)) return;
      const dataUrl = await captureTabImage(tab, {
        format: 'jpeg',
        quality: 74,
        scale: 0.4,
      });
      updateCache(tabId, tab.url, dataUrl, Boolean(tab.incognito));
    } catch (_) {
      // Tab may have closed, navigated to restricted URL, or be unavailable
    }
  }, delayMs);
  pendingTimers.set(tabId, timerId);
}

// Keep thumbnails warm as user browses & prune navigated-away URLs
browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    schedulePrune(600);
    if (tab && tab.status === 'complete' && canCaptureUrl(tab.url)) {
      scheduleBgCapture(tabId, 450);
    }
  }
  if (changeInfo.status === 'complete' && tab && canCaptureUrl(tab.url)) {
    scheduleBgCapture(tabId, 450);
  }
});

browser.tabs.onActivated.addListener(({ tabId }) => {
  scheduleBgCapture(tabId, 320);
});

browser.tabs.onRemoved.addListener((tabId) => {
  if (pendingTimers.has(tabId)) {
    clearTimeout(pendingTimers.get(tabId));
    pendingTimers.delete(tabId);
  }
  tabCache.delete(tabId);
  schedulePrune(350);
});

browser.windows.onRemoved.addListener((windowId) => {
  windowIconColor.delete(windowId);
  schedulePrune(350);
});

browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  switch (msg.type) {
    case 'CACHE_GET_FOR_TABS': {
      // Deduplicated single-copy lookup scoped strictly to requested tabs
      const byTabId = {};
      const list = Array.isArray(msg.tabs) ? msg.tabs : [];
      for (const item of list) {
        if (item.url && isExternalExtensionUrl(item.url)) {
          continue;
        }
        const pageKey = item.url ? getInternalPageKey(item.url) : '';
        if (pageKey && redactedInternalKeys.has(pageKey)) {
          continue;
        }
        const entry = tabCache.get(item.id);
        if (entry && entry.dataUrl && (!item.url || !entry.url || isSameCacheOrigin(entry.url, item.url))) {
          byTabId[item.id] = entry.dataUrl;
        } else if (item.url && urlCache.has(item.url)) {
          byTabId[item.id] = urlCache.get(item.url);
        }
      }
      sendResponse({ byTabId, redactedKeys: [...redactedInternalKeys] });
      return true;
    }

    case 'CACHE_MARK_REDACTED': {
      if (typeof msg.key === 'string' && msg.key) {
        redactedInternalKeys.add(msg.key);
      }
      if (typeof msg.tabId === 'number') tabCache.delete(msg.tabId);
      if (typeof msg.url === 'string' && urlCache.has(msg.url)) {
        urlCache.delete(msg.url);
        dirtyUrls.delete(msg.url);
        deletedUrls.add(msg.url);
        scheduleFlush(200);
      }
      sendResponse({ ok: true });
      return true;
    }

    case 'CACHE_UPDATE': {
      updateCache(msg.tabId, msg.url, msg.dataUrl, Boolean(msg.incognito));
      sendResponse({ ok: true });
      return true;
    }

    case 'CACHE_DELETE': {
      if (typeof msg.tabId === 'number') tabCache.delete(msg.tabId);
      if (msg.dropUrl && typeof msg.url === 'string' && urlCache.has(msg.url)) {
        urlCache.delete(msg.url);
        dirtyUrls.delete(msg.url);
        deletedUrls.add(msg.url);
        scheduleFlush(200);
      }
      schedulePrune(200);
      sendResponse({ ok: true });
      return true;
    }
  }
});

// Keep toolbar button tooltip synced with the user's actual configured shortcut
function applyActionTitle(shortcut) {
  if (!browser.browserAction || typeof browser.browserAction.setTitle !== 'function') return;
  const trimmed = typeof shortcut === 'string' ? shortcut.trim() : '';
  const title = trimmed
    ? browser.i18n.getMessage('actionTitleWithShortcut', [trimmed])
    : browser.i18n.getMessage('actionTitle');
  if (title) {
    browser.browserAction.setTitle({ title }).catch(() => {});
  }
}

async function syncActionTitle() {
  if (!browser.commands || typeof browser.commands.getAll !== 'function') return;
  try {
    const commands = await browser.commands.getAll();
    const cmd = commands.find((c) => c.name === '_execute_browser_action');
    applyActionTitle(cmd ? cmd.shortcut : '');
  } catch (_) {}
}

syncActionTitle();

if (browser.commands && browser.commands.onChanged) {
  browser.commands.onChanged.addListener((changeInfo) => {
    if (changeInfo && changeInfo.name === '_execute_browser_action') {
      applyActionTitle(changeInfo.newShortcut);
    }
  });
}

// Keep toolbar icon color synced with Firefox themes (Nova, custom, dynamic, etc.)
const ICON_SIZES = [16, 24, 32];
const ICON_RECTS = [
  [1.5, 2.5],
  [9.5, 2.5],
  [1.5, 9.5],
  [9.5, 9.5],
];
const ICON_CACHE_LIMIT = 24;
const NOVA_DEFAULT_LIGHT_ICON = '#75669f'; // Mozilla Acorn Violet Desaturated 50
const NOVA_DEFAULT_DARK_ICON = '#e7e1f8'; // Firefox 162 Nova default dark toolbar icon
const iconImageDataCache = new Map(); // color -> { 16: ImageData, 24: ImageData, 32: ImageData }
const windowIconColor = new Map(); // windowId (or 'global') -> resolved color string or ''
const darkSchemeMedia = typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : null;
let isNovaLockedVersion = false;

function normalizeThemeColor(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(val) && val.length >= 3) {
    const [r, g, b, a] = val;
    return val.length >= 4
      ? `rgba(${r}, ${g}, ${b}, ${a})`
      : `rgb(${r}, ${g}, ${b})`;
  }
  return null;
}

function extractToolbarIconColor(theme) {
  if (!theme || !theme.colors) return null;
  const c = theme.colors;
  return (
    normalizeThemeColor(c.icons) ||
    normalizeThemeColor(c.toolbar_text) ||
    normalizeThemeColor(c.bookmark_text) ||
    normalizeThemeColor(c.tab_background_text)
  );
}

function parseCssColorRgb(color) {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#010203';
  ctx.fillStyle = color;
  if (ctx.fillStyle === '#010203') {
    ctx.fillStyle = '#fefdfc';
    ctx.fillStyle = color;
    if (ctx.fillStyle === '#fefdfc') return null;
  }
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

function rgbLuminance(r, g, b) {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function tintWhiteForNovaDarkToolbar(r, g, b) {
  const [h, s] = rgbToHsl(r, g, b);
  const targetSat = s < 0.12 ? s : Math.min(s, 0.85);
  const [nr, ng, nb] = hslToRgb(h, targetSat, 0.95);
  return `rgb(${nr}, ${ng}, ${nb})`;
}

function liftColorForDarkToolbar(r, g, b) {
  const [hNorm, s] = rgbToHsl(r, g, b);
  const isNeutral = s < 0.12;
  if (isNeutral) {
    const [nr, ng, nb] = hslToRgb(hNorm, s, 0.88);
    return `rgb(${nr}, ${ng}, ${nb})`;
  }

  let hDeg = hNorm * 360;
  // Compensate warm-hue shift used by light-mode darkened Classic icons (red/orange/yellow)
  if (hDeg >= 10 && hDeg < 42) {
    hDeg += 9;
  } else if (hDeg >= 332 && hDeg < 352) {
    hDeg += 12;
  }
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const targetSat = Math.min(s, 0.92);
  const targetLum = hDeg >= 38 && hDeg <= 65 ? 0.78 : 0.72;

  let lo = 0.50;
  let hi = 0.92;
  let best = hslToRgb(h, targetSat, 0.72);
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    const cand = hslToRgb(h, targetSat, mid);
    best = cand;
    if (rgbLuminance(cand[0], cand[1], cand[2]) < targetLum) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return `rgb(${best[0]}, ${best[1]}, ${best[2]})`;
}

function renderToolbarIconSet(color) {
  if (iconImageDataCache.has(color)) {
    return iconImageDataCache.get(color);
  }
  if (!parseCssColorRgb(color)) return null;

  const imageData = {};
  for (const size of ICON_SIZES) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const scale = size / 16;
    ctx.scale(scale, scale);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';

    ctx.beginPath();
    for (const [x, y] of ICON_RECTS) {
      ctx.roundRect(x, y, 5, 4, 1.2);
    }
    ctx.stroke();

    imageData[size] = ctx.getImageData(0, 0, size, size);
  }

  if (iconImageDataCache.size >= ICON_CACHE_LIMIT) {
    const oldestKey = iconImageDataCache.keys().next().value;
    iconImageDataCache.delete(oldestKey);
  }
  iconImageDataCache.set(color, imageData);
  return imageData;
}

function hasThemeImages(theme) {
  const imgs = theme && theme.images;
  if (!imgs) return false;
  if (imgs.theme_frame || imgs.headerURL) return true;
  if (Array.isArray(imgs.additional_backgrounds) && imgs.additional_backgrounds.length > 0) {
    return true;
  }
  return false;
}

function resolveToolbarIconColor(theme) {
  const isDark = Boolean(darkSchemeMedia && darkSchemeMedia.matches);
  const explicit = extractToolbarIconColor(theme);
  if (explicit) {
    // Work around Firefox Bug 1542044: dual-mode themes expose light-mode dark icon
    // colors in theme.getCurrent() even when dark_theme is active.
    if (isDark) {
      const rgb = parseCssColorRgb(explicit);
      if (rgb && rgbLuminance(rgb[0], rgb[1], rgb[2]) < 0.45) {
        // Nova / gradient-header themes use ultra-pale tinted white icons in dark mode
        if (hasThemeImages(theme)) {
          return tintWhiteForNovaDarkToolbar(rgb[0], rgb[1], rgb[2]);
        }
        // Flat solid-color Classic themes preserve their vibrant hue in dark mode
        return liftColorForDarkToolbar(rgb[0], rgb[1], rgb[2]);
      }
    }
    return explicit;
  }
  if (isNovaLockedVersion) {
    return isDark ? NOVA_DEFAULT_DARK_ICON : NOVA_DEFAULT_LIGHT_ICON;
  }
  return null;
}

async function applyThemeToIcon(theme, windowId) {
  if (!browser.browserAction || typeof browser.browserAction.setIcon !== 'function') return;
  const key = typeof windowId === 'number' ? windowId : 'global';
  const color = resolveToolbarIconColor(theme) || '';
  if (windowIconColor.get(key) === color) return;

  try {
    if (color) {
      const imageData = renderToolbarIconSet(color);
      if (imageData) {
        const details = typeof windowId === 'number' ? { imageData, windowId } : { imageData };
        await browser.browserAction.setIcon(details);
        windowIconColor.set(key, color);
        return;
      }
    }
    const resetDetails = typeof windowId === 'number' ? { path: null, windowId } : { path: null };
    await browser.browserAction.setIcon(resetDetails);
    windowIconColor.set(key, '');
  } catch (_) {}
}

async function syncWindowTheme(windowId) {
  if (!browser.theme || typeof browser.theme.getCurrent !== 'function') return;
  try {
    const theme = typeof windowId === 'number'
      ? await browser.theme.getCurrent(windowId)
      : await browser.theme.getCurrent();
    await applyThemeToIcon(theme, windowId);
  } catch (_) {}
}

async function syncAllWindowThemes() {
  if (!browser.theme || typeof browser.theme.getCurrent !== 'function') return;
  try {
    if (browser.windows && typeof browser.windows.getAll === 'function') {
      const wins = await browser.windows.getAll();
      await Promise.all(wins.map((w) => syncWindowTheme(w.id)));
      return;
    }
    await syncWindowTheme();
  } catch (_) {}
}

async function initThemeIconSync() {
  try {
    if (browser.runtime && typeof browser.runtime.getBrowserInfo === 'function') {
      const info = await browser.runtime.getBrowserInfo();
      const major = parseInt(String(info && info.version ? info.version : ''), 10);
      isNovaLockedVersion = Number.isFinite(major) && major >= 162;
    }
  } catch (_) {}
  await syncAllWindowThemes();
}

initThemeIconSync();

if (darkSchemeMedia && typeof darkSchemeMedia.addEventListener === 'function') {
  darkSchemeMedia.addEventListener('change', () => {
    windowIconColor.clear();
    syncAllWindowThemes();
  });
}

if (browser.theme && browser.theme.onUpdated) {
  browser.theme.onUpdated.addListener((updateInfo) => {
    if (!updateInfo) return;
    if (typeof updateInfo.windowId === 'number') {
      applyThemeToIcon(updateInfo.theme, updateInfo.windowId);
    } else {
      windowIconColor.clear();
      applyThemeToIcon(updateInfo.theme);
      syncAllWindowThemes();
    }
  });
}

if (browser.windows && browser.windows.onCreated) {
  browser.windows.onCreated.addListener((win) => {
    if (win && typeof win.id === 'number') {
      syncWindowTheme(win.id);
    }
  });
}

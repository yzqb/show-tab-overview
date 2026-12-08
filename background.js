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
const pendingTimers = new Map(); // tabId -> timeoutId
let flushTimer = null;
let pruneTimer = null;

// Restore per-URL thumbnails on startup (and migrate/clean legacy bulk key if present)
browser.storage.local
  .get(null)
  .then((all) => {
    if (!all || typeof all !== 'object') return;

    for (const [key, val] of Object.entries(all)) {
      if (key.startsWith(THUMB_PREFIX) && typeof val === 'string' && val.startsWith('data:image/')) {
        urlCache.set(key.slice(THUMB_PREFIX.length), val);
      }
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

function canCaptureUrl(url) {
  if (!url) return false;
  return (
    !url.startsWith('about:') &&
    !url.startsWith('moz-extension:') &&
    !url.startsWith('chrome:') &&
    !url.startsWith('resource:') &&
    !url.startsWith('view-source:') &&
    !url.startsWith('javascript:')
  );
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
        if (!tab.incognito && tab.url && canCaptureUrl(tab.url)) {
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
  if (!incognito && url && canCaptureUrl(url)) {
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
      const dataUrl = await browser.tabs.captureTab(tabId, {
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

browser.windows.onRemoved.addListener(() => {
  schedulePrune(350);
});

browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  switch (msg.type) {
    case 'CACHE_GET_FOR_TABS': {
      // Deduplicated single-copy lookup scoped strictly to requested tabs
      const byTabId = {};
      const list = Array.isArray(msg.tabs) ? msg.tabs : [];
      for (const item of list) {
        const entry = tabCache.get(item.id);
        if (entry && entry.dataUrl) {
          byTabId[item.id] = entry.dataUrl;
        } else if (item.url && urlCache.has(item.url)) {
          byTabId[item.id] = urlCache.get(item.url);
        }
      }
      sendResponse({ byTabId });
      return true;
    }

    case 'CACHE_UPDATE': {
      updateCache(msg.tabId, msg.url, msg.dataUrl, Boolean(msg.incognito));
      sendResponse({ ok: true });
      return true;
    }

    case 'CACHE_DELETE': {
      if (typeof msg.tabId === 'number') tabCache.delete(msg.tabId);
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

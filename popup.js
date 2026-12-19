'use strict';

(function () {
  // ── DOM References ─────────────────────────────────────────────────────────
  const html = document.documentElement;
  const headerEl = document.getElementById('header');
  const searchEl = document.getElementById('search');
  const btnSearchClear = document.getElementById('btn-search-clear');
  const countEl = document.getElementById('count');
  const btnNewTab = document.getElementById('btn-new-tab');
  const btnSettings = document.getElementById('btn-settings');
  const gridWrap = document.getElementById('grid-wrap');
  const gridEl = document.getElementById('grid');

  const settingsEl = document.getElementById('settings');
  const settingsBack = document.getElementById('settings-back');
  const settingsColPills = document.getElementById('settings-col-pills');
  const settingsThemePills = document.getElementById('settings-theme-pills');
  const settingsAccentPills = document.getElementById('settings-accent-pills');
  const linkShortcuts = document.getElementById('link-shortcuts');
  const shortcutOpenKey = document.getElementById('shortcut-open-key');
  const tooltipEl = document.getElementById('tab-tooltip');
  const tooltipTitleEl = document.getElementById('tab-tooltip-title');
  const tooltipUrlEl = document.getElementById('tab-tooltip-url');
  const cardMenuEl = document.getElementById('card-menu');

  // ── Constants & Settings ───────────────────────────────────────────────────
  const DEFAULT_SETTINGS = {
    cols: 4,
    theme: 'auto',
    accent: 'theme',
  };

  const VALID_COLS = [3, 4, 5];
  const VALID_THEMES = ['auto', 'light', 'dark'];
  const VALID_ACCENTS = ['theme', 'nova', 'proton'];
  const MAX_CONCURRENT_CAPTURES = 3;

  let settings = { ...DEFAULT_SETTINGS };
  let currentWindowId = null;
  let allTabs = [];
  let filteredTabs = [];
  let focusedIdx = -1;

  // Preview cache (tabId -> dataUrl for current window)
  const tabCache = new Map();
  const redactedInternalKeys = new Set();

  // On-open & on-load capture scheduling (no background polling)
  const visibleTabIds = new Set();
  const capturedThisOpen = new Set();
  const queuedTabIds = new Set();
  const priorityQueue = [];
  const normalQueue = [];
  const inFlightTabIds = new Set();
  let activeCaptures = 0;
  let captureObserver = null;

  // ── i18n Helper ────────────────────────────────────────────────────────────
  function t(key, substitutions) {
    try {
      const msg = browser.i18n.getMessage(key, substitutions);
      if (msg) return msg;
    } catch (_) {}
    return key;
  }

  function applyI18n() {
    try {
      const uiLang = browser.i18n.getUILanguage();
      if (uiLang) html.lang = uiLang;
    } catch (_) {}

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.title = t(el.dataset.i18nTitle);
    });
    document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
      el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
    });
    document.querySelectorAll('[data-i18n-cols]').forEach((el) => {
      el.textContent = t('columnsOption', [el.dataset.i18nCols]);
    });
  }

  // ── Safe SVG Helper (zero innerHTML) ───────────────────────────────────────
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs = {}, children = []) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    for (const child of children) {
      el.appendChild(child);
    }
    return el;
  }

  function makeNativeIconSvg(iconName) {
    const icons = window.FIREFOX_NATIVE_ICONS;
    const def = icons && (icons[iconName] || icons.defaultFavicon);
    if (!def) {
      return svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('circle', { cx: 8, cy: 8, r: 6.5, stroke: 'currentColor', 'stroke-width': 1.4 }),
      ]);
    }

    const paths = def.both || (isNovaLockedVersion ? def.nova : def.proton) || def.nova || def.proton || [];
    const children = paths.map((p) => {
      const attrs = { d: p.d };
      if (p.fillRule) {
        attrs['fill-rule'] = p.fillRule;
        attrs['clip-rule'] = p.fillRule;
      }
      return svgEl('path', attrs);
    });

    return svgEl(
      'svg',
      {
        viewBox: def.viewBox || '0 0 16 16',
        fill: 'currentColor',
        'aria-hidden': 'true',
      },
      children
    );
  }

  function makeDefaultFaviconSvg() {
    return makeNativeIconSvg('defaultFavicon');
  }

  function isTabLoading(tab) {
    return Boolean(tab && tab.status === 'loading' && !tab.discarded);
  }

  function makeLoadingIndicator() {
    const wrap = document.createElement('div');
    wrap.className = 'fav-loading';
    wrap.setAttribute('aria-hidden', 'true');
    const dot = document.createElement('span');
    dot.className = 'fav-loading-dot';
    wrap.appendChild(dot);
    return wrap;
  }

  function getAboutIconName(pageKey) {
    switch (pageKey) {
      case 'about:preferences':
      case 'about:settings':
      case 'about:config':
        return 'settings';
      case 'about:addons':
        return 'extension';
      case 'about:debugging':
      case 'about:devtools':
      case 'about:devtools-toolbox':
        return 'developer';
      case 'about:downloads':
        return 'downloads';
      case 'about:logins':
      case 'about:loginsimportreport':
      case 'about:passwords':
        return 'login';
      case 'about:protections':
        return 'dashboard';
      case 'about:certificate':
        return 'security';
      case 'about:support':
      case 'about:troubleshooting':
        return 'help';
      case 'about:profiles':
        return 'avatar';
      case 'about:processes':
      case 'about:performance':
      case 'about:memory':
      case 'about:networking':
      case 'about:telemetry':
        return 'performance';
      case 'about:reader':
        return 'reader';
      case 'about:privatebrowsing':
        return 'privateBrowsing';
      case 'about:firefoxview':
        return 'firefoxView';
      case 'about:newtab':
      case 'about:home':
      case 'about:welcome':
        return 'firefox';
      default:
        return 'defaultFavicon';
    }
  }

  function makeAboutSvg(url) {
    return makeNativeIconSvg(getAboutIconName(getInternalPageKey(url)));
  }

  function makePinSvg() {
    return svgEl('svg', { class: 'pin-icon', viewBox: '0 0 14 14', fill: 'currentColor', 'aria-hidden': 'true' }, [
      svgEl('path', { d: 'M8.9 1.6a.7.7 0 0 1 1 0l2.5 2.5a.7.7 0 0 1-.2 1.1l-1.9.9-.6 2.1a.7.7 0 0 1-1.1.3L6.8 7 3.2 10.6a.65.65 0 0 1-.9-.9L5.9 6.1 4.4 4.3a.7.7 0 0 1 .3-1.1l2.1-.6.9-1.9c.1-.1.1-.1.2-.1z' }),
    ]);
  }

  function makeCloseSvg() {
    return svgEl('svg', { viewBox: '0 0 12 12', fill: 'none' }, [
      svgEl('path', { d: 'M3 3l6 6M9 3l-6 6', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' }),
    ]);
  }

  function makeSpeakerPlayingSvg() {
    // Firefox native tab-audio-playing-small.svg style with animated sound waves
    return svgEl('svg', { viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' }, [
      svgEl('path', {
        d: 'M2.1 5.9h2.2l3.1-2.75a.8.8 0 0 1 1.35.58v8.54a.8.8 0 0 1-1.35.58L4.3 10.1H2.1a.9.9 0 0 1-.9-.9V6.8a.9.9 0 0 1 .9-.9z',
      }),
      svgEl('path', {
        class: 'wave-1',
        d: 'M10.35 5.1a.75.75 0 0 1 1.06.04 4.3 4.3 0 0 1 0 5.72.75.75 0 1 1-1.1-1.02 2.8 2.8 0 0 0 0-3.68.75.75 0 0 1 .04-1.06z',
      }),
      svgEl('path', {
        class: 'wave-2',
        d: 'M12.3 3.1a.75.75 0 0 1 1.06.03 6.9 6.9 0 0 1 0 9.74.75.75 0 1 1-1.08-1.04 5.4 5.4 0 0 0 0-7.66.75.75 0 0 1 .02-1.07z',
      }),
    ]);
  }

  function makeSpeakerMutedSvg() {
    // Firefox native tab-audio-muted-small.svg style (speaker + diagonal slash)
    return svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' }, [
      svgEl('path', {
        d: 'M2.1 5.9h2.2l.48-.43 4.02 4.02v2.78a.8.8 0 0 1-1.35.58L4.3 10.1H2.1a.9.9 0 0 1-.9-.9V6.8a.9.9 0 0 1 .9-.9z',
        fill: 'currentColor',
      }),
      svgEl('path', {
        d: 'M8.75 3.73v3.52L6.3 4.8l1.1-.95a.8.8 0 0 1 1.35.58z',
        fill: 'currentColor',
      }),
      svgEl('path', {
        d: 'M10.8 5.6a3.9 3.9 0 0 1 .9 2.4c0 .54-.11 1.06-.31 1.54l1.16 1.16a5.4 5.4 0 0 0-.65-6.16l-1.1 1.06z',
        fill: 'currentColor',
        opacity: '0.55',
      }),
      svgEl('path', {
        d: 'M2.2 2.2l11.6 11.6',
        stroke: 'currentColor',
        'stroke-width': '1.7',
        'stroke-linecap': 'round',
      }),
    ]);
  }

  function makePlusSvg() {
    return svgEl('svg', { viewBox: '0 0 16 16', fill: 'none' }, [
      svgEl('path', { d: 'M8 3v10M3 8h10', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' }),
    ]);
  }

  function makeReloadSvg() {
    return svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' }, [
      svgEl('path', {
        d: 'M13 8a5 5 0 1 1-1.35-3.42',
        stroke: 'currentColor',
        'stroke-width': 1.5,
        'stroke-linecap': 'round',
      }),
      svgEl('path', {
        d: 'M12.2 2.4v2.6H9.6',
        stroke: 'currentColor',
        'stroke-width': 1.5,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    ]);
  }

  function makeUnloadSvg() {
    return svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' }, [
      svgEl('path', {
        d: 'M12.6 9.8A5.2 5.2 0 0 1 6.2 3.4a5.4 5.4 0 1 0 6.4 6.4z',
        stroke: 'currentColor',
        'stroke-width': 1.45,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    ]);
  }

  function makeDuplicateSvg() {
    return svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' }, [
      svgEl('rect', {
        x: 5.5,
        y: 5.5,
        width: 8,
        height: 8,
        rx: 1.8,
        stroke: 'currentColor',
        'stroke-width': 1.45,
      }),
      svgEl('path', {
        d: 'M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7',
        stroke: 'currentColor',
        'stroke-width': 1.45,
        'stroke-linecap': 'round',
      }),
    ]);
  }

  function makeEmptySearchSvg() {
    return svgEl('svg', { viewBox: '0 0 48 48', fill: 'none' }, [
      svgEl('circle', { cx: 21, cy: 21, r: 12.5, stroke: 'currentColor', 'stroke-width': 2.2 }),
      svgEl('path', { d: 'M30.5 30.5L41 41', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round' }),
    ]);
  }

  // ── Theme-Adaptive Accent Color ────────────────────────────────────────────
  const ACCENT_CSS_PROPS = [
    '--accent',
    '--accent-hover',
    '--accent-soft',
    '--accent-ring',
    '--audio-glow-border',
    '--audio-glow-a',
    '--audio-glow-b',
  ];
  const NOVA_DEFAULT_ACCENT_LIGHT = [117, 66, 229]; // #7542e5 (Acorn Violet 60)
  const NOVA_DEFAULT_ACCENT_DARK = [184, 156, 245]; // #b89cf5 (Acorn Violet 35)
  const NEUTRAL_ACCENT_LIGHT = [32, 32, 38]; // #202026 (monochrome charcoal)
  const NEUTRAL_ACCENT_DARK = [228, 228, 236]; // #e4e4ec (monochrome silver-white)
  const darkSchemeMedia = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

  let currentAccentSource = null; // null | { mode: 'nova-default' | 'neutral' } | { mode: 'rgb', rgb: [r, g, b] }
  let isNovaLockedVersion = false;

  function isPopupDark() {
    if (settings.theme === 'dark') return true;
    if (settings.theme === 'light') return false;
    return Boolean(darkSchemeMedia && darkSchemeMedia.matches);
  }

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

  function calibrateAccentRgb(rgb, dark) {
    const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    const targetSat = Math.min(Math.max(s, 0.55), 0.86);
    const targetLum = dark ? 0.66 : 0.39;

    let lo = dark ? 0.45 : 0.22;
    let hi = dark ? 0.88 : 0.62;
    let best = hslToRgb(h, targetSat, dark ? 0.65 : 0.44);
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
    return best;
  }

  function isSystemAccentKeyword(cssColor) {
    const lower = cssColor.toLowerCase();
    return lower === 'accentcolor' || lower === 'accentcolortext';
  }

  function extractAccentSourceFromTheme(theme) {
    const c = theme && theme.colors;
    if (c) {
      const candidates = [
        c.icons_attention,
        c.toolbar_field_border_focus,
        c.popup_highlight,
        c.tab_line,
        c.icons,
        c.toolbar_text,
        c.bookmark_text,
        c.frame,
      ];
      let sawNeutralColor = false;
      let sawSystemAccent = false;
      for (const raw of candidates) {
        const cssColor = normalizeThemeColor(raw);
        if (!cssColor) continue;
        if (isSystemAccentKeyword(cssColor)) {
          sawSystemAccent = true;
          continue;
        }
        const rgb = parseCssColorRgb(cssColor);
        if (!rgb) continue;
        const [, sat] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
        if (sat >= 0.14) {
          return { mode: 'rgb', rgb };
        }
        sawNeutralColor = true;
      }
      if (sawNeutralColor) {
        return { mode: 'neutral' };
      }
      if (sawSystemAccent) {
        return isNovaLockedVersion ? { mode: 'nova-default' } : null;
      }
    }
    if (isNovaLockedVersion) {
      return { mode: 'nova-default' };
    }
    return null;
  }

  function clearAccentOverrides() {
    for (const prop of ACCENT_CSS_PROPS) {
      html.style.removeProperty(prop);
    }
  }

  function resolveThemeAccentRgb(dark) {
    if (!currentAccentSource) return null;
    if (currentAccentSource.mode === 'nova-default') {
      return dark ? NOVA_DEFAULT_ACCENT_DARK : NOVA_DEFAULT_ACCENT_LIGHT;
    }
    if (currentAccentSource.mode === 'neutral') {
      return dark ? NEUTRAL_ACCENT_DARK : NEUTRAL_ACCENT_LIGHT;
    }
    if (currentAccentSource.mode === 'rgb' && Array.isArray(currentAccentSource.rgb)) {
      return calibrateAccentRgb(currentAccentSource.rgb, dark);
    }
    return null;
  }

  function applyAccentRgb(baseRgb, dark) {
    const [r, g, b] = baseRgb;
    const [h, s, l] = rgbToHsl(r, g, b);
    const hoverL = dark
      ? Math.min(l > 0.85 ? 0.97 : 0.92, l + 0.07)
      : Math.max(l < 0.25 ? 0.04 : 0.18, l - 0.07);
    const [hr, hg, hb] = hslToRgb(h, s, hoverL);

    html.style.setProperty('--accent', `rgb(${r}, ${g}, ${b})`);
    html.style.setProperty('--accent-hover', `rgb(${hr}, ${hg}, ${hb})`);
    html.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, ${dark ? 0.20 : 0.12})`);
    html.style.setProperty('--accent-ring', `rgba(${r}, ${g}, ${b}, ${dark ? 0.42 : 0.34})`);
    html.style.setProperty('--audio-glow-border', `rgba(${r}, ${g}, ${b}, ${dark ? 0.28 : 0.20})`);
    html.style.setProperty(
      '--audio-glow-a',
      `0 0 0px 0px rgba(${r}, ${g}, ${b}, 0), 0 2px ${dark ? 8 : 6}px rgba(0, 0, 0, ${dark ? 0.36 : 0.12})`
    );
    html.style.setProperty(
      '--audio-glow-b',
      `0 0 ${dark ? 22 : 18}px 1px rgba(${r}, ${g}, ${b}, ${dark ? 0.48 : 0.38}), 0 2px ${dark ? 8 : 6}px rgba(0, 0, 0, ${dark ? 0.36 : 0.12})`
    );
  }

  function applyAccentToUI() {
    const dark = isPopupDark();
    const themeRgb = resolveThemeAccentRgb(dark);
    if (themeRgb) {
      html.style.setProperty('--swatch-theme', `rgb(${themeRgb[0]}, ${themeRgb[1]}, ${themeRgb[2]})`);
    } else {
      html.style.removeProperty('--swatch-theme');
    }

    if (settings.accent === 'proton') {
      clearAccentOverrides();
      return;
    }

    if (settings.accent === 'nova') {
      applyAccentRgb(dark ? NOVA_DEFAULT_ACCENT_DARK : NOVA_DEFAULT_ACCENT_LIGHT, dark);
      return;
    }

    if (!themeRgb) {
      clearAccentOverrides();
      return;
    }
    applyAccentRgb(themeRgb, dark);
  }

  function applyThemeForPopup(theme) {
    currentAccentSource = extractAccentSourceFromTheme(theme);
    try {
      if (currentAccentSource) {
        localStorage.setItem('tabOverviewAccentFast', JSON.stringify(currentAccentSource));
      } else {
        localStorage.removeItem('tabOverviewAccentFast');
      }
    } catch (_) {}
    applyAccentToUI();
  }

  async function detectBrowserVersion() {
    try {
      if (browser.runtime && typeof browser.runtime.getBrowserInfo === 'function') {
        const info = await browser.runtime.getBrowserInfo();
        const major = parseInt(String(info && info.version ? info.version : ''), 10);
        isNovaLockedVersion = Number.isFinite(major) && major >= 162;
      }
    } catch (_) {}
  }

  async function syncThemeAccent() {
    if (!browser.theme || typeof browser.theme.getCurrent !== 'function') return;
    try {
      const theme = currentWindowId !== null
        ? await browser.theme.getCurrent(currentWindowId)
        : await browser.theme.getCurrent();
      applyThemeForPopup(theme);
    } catch (_) {}
  }

  function onBrowserThemeUpdated(updateInfo) {
    if (!updateInfo) return;
    if (typeof updateInfo.windowId === 'number' && currentWindowId !== null && updateInfo.windowId !== currentWindowId) {
      return;
    }
    applyThemeForPopup(updateInfo.theme);
  }

  function onColorSchemeChanged() {
    applyAccentToUI();
  }

  // ── Settings Management ────────────────────────────────────────────────────
  function applyInstantCachedSettings() {
    try {
      const raw = localStorage.getItem('tabOverviewSettingsFast');
      if (raw) {
        const s = JSON.parse(raw);
        if (VALID_COLS.includes(Number(s.cols))) settings.cols = Number(s.cols);
        if (VALID_THEMES.includes(s.theme)) settings.theme = s.theme;
        if (VALID_ACCENTS.includes(s.accent)) settings.accent = s.accent;
      }
    } catch (_) {}
    try {
      const accentRaw = localStorage.getItem('tabOverviewAccentFast');
      if (accentRaw) currentAccentSource = JSON.parse(accentRaw);
    } catch (_) {}
    applySettingsToUI();
  }

  async function loadSettings() {
    try {
      const stored = await browser.storage.local.get('tabOverviewSettings');
      if (stored && stored.tabOverviewSettings) {
        const s = stored.tabOverviewSettings;
        settings = {
          cols: VALID_COLS.includes(Number(s.cols)) ? Number(s.cols) : DEFAULT_SETTINGS.cols,
          theme: VALID_THEMES.includes(s.theme) ? s.theme : DEFAULT_SETTINGS.theme,
          accent: VALID_ACCENTS.includes(s.accent) ? s.accent : DEFAULT_SETTINGS.accent,
        };
      }
    } catch (_) {
      settings = { ...DEFAULT_SETTINGS };
    }
    try {
      localStorage.setItem('tabOverviewSettingsFast', JSON.stringify({
        cols: settings.cols,
        theme: settings.theme,
        accent: settings.accent,
      }));
    } catch (_) {}
    applySettingsToUI();
  }

  function saveSettings() {
    try {
      localStorage.setItem('tabOverviewSettingsFast', JSON.stringify({
        cols: settings.cols,
        theme: settings.theme,
        accent: settings.accent,
      }));
    } catch (_) {}
    browser.storage.local.set({ tabOverviewSettings: settings }).catch(() => {});
  }

  function applySettingsToUI() {
    html.dataset.theme = settings.theme;
    html.dataset.cols = String(settings.cols);
    html.style.setProperty('--cols', String(settings.cols));

    // Sync settings drawer controls
    settingsColPills.querySelectorAll('.pill-btn').forEach((btn) => {
      const active = Number(btn.dataset.cols) === settings.cols;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    settingsThemePills.querySelectorAll('.pill-btn').forEach((btn) => {
      const active = btn.dataset.theme === settings.theme;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (settingsAccentPills) {
      settingsAccentPills.querySelectorAll('.pill-btn').forEach((btn) => {
        const active = btn.dataset.accent === settings.accent;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }

    applyAccentToUI();
  }

  function setCols(n) {
    if (!VALID_COLS.includes(n) || settings.cols === n) return;
    settings.cols = n;
    applySettingsToUI();
    saveSettings();
    // Re-capture visible cards if zooming into larger columns for sharper detail
    if (n <= 3) {
      for (const tabId of visibleTabIds) {
        enqueueCapture(tabId, false);
      }
    }
  }

  // ── Utilities ──────────────────────────────────────────────────────────────
  const OWN_EXTENSION_PREFIX = (() => {
    try {
      return browser.runtime && typeof browser.runtime.getURL === 'function' ? browser.runtime.getURL('') : '';
    } catch (_) {
      return '';
    }
  })();

  function isExternalExtensionUrl(url) {
    if (!url) return false;
    const lower = url.toLowerCase();
    if (!lower.startsWith('moz-extension:')) return false;
    return !(OWN_EXTENSION_PREFIX && lower.startsWith(OWN_EXTENSION_PREFIX.toLowerCase()));
  }

  function canCapture(tab) {
    if (!tab || !tab.url || tab.discarded) return false;
    if (tab.url.startsWith('javascript:')) return false;
    if (isExternalExtensionUrl(tab.url)) return false;
    return true;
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

  function downscaleImageToJpeg(img, maxWidth, quality = 0.78) {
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

    const quality = (options && options.quality ? options.quality : 76) / 100;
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
          browser.runtime
            .sendMessage({ type: 'CACHE_MARK_REDACTED', key: pageKey, tabId: tab.id, url: tab.url || '' })
            .catch(() => {});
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

  function showFallbackPlaceholder(tabId, tab, force = false) {
    const card = gridEl.querySelector(`.card[data-tab-id="${tabId}"]`);
    if (!card) return;
    const preview = card.querySelector('.preview');
    if (!preview) return;
    const hasThumb = Boolean(preview.querySelector('img.thumb'));
    if (hasThumb && !force) return;
    if (!hasThumb && preview.querySelector('.placeholder')) return;
    const badge = preview.querySelector('.discarded-badge');
    preview.replaceChildren(buildPlaceholder(tab));
    if (badge) preview.appendChild(badge);
  }

  function isValidImageUrl(url) {
    return Boolean(
      url &&
      (url.startsWith('http://') ||
        url.startsWith('https://') ||
        url.startsWith('data:image/') ||
        (OWN_EXTENSION_PREFIX && url.startsWith(OWN_EXTENSION_PREFIX)))
    );
  }

  function getCachedThumbnail(tab) {
    return tabCache.get(tab.id) || null;
  }

  function getCaptureOptions() {
    switch (settings.cols) {
      case 3: return { format: 'jpeg', quality: 78, scale: 0.45 };
      case 4: return { format: 'jpeg', quality: 75, scale: 0.36 };
      default: return { format: 'jpeg', quality: 72, scale: 0.31 };
    }
  }

  function getPlaceholderLabel(tab) {
    if (!tab.url) return t('newTabPage');
    if (tab.url === 'about:newtab' || tab.url === 'about:home') return t('newTabPage');
    if (tab.url.startsWith('about:')) return getInternalPageKey(tab.url) || tab.url;
    if (tab.url.startsWith('moz-extension:')) {
      if (tab.title && !tab.title.startsWith('moz-extension://')) return tab.title;
      try {
        const pathname = new URL(tab.url).pathname.replace(/^\/+/, '');
        return pathname || 'moz-extension';
      } catch (_) {
        return tab.title || 'moz-extension';
      }
    }
    if (tab.discarded) return t('discardedTabLabel');
    try {
      return new URL(tab.url).hostname || tab.title || '';
    } catch (_) {
      return tab.title || '';
    }
  }

  // ── Card Building & Incremental Updates ────────────────────────────────────
  function makeFavNode(tab) {
    if (isTabLoading(tab)) {
      return makeLoadingIndicator();
    }
    if (isValidImageUrl(tab.favIconUrl)) {
      const img = document.createElement('img');
      img.className = 'fav';
      img.src = tab.favIconUrl;
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.addEventListener('error', () => {
        if (!img.isConnected) return;
        const latest = allTabs.find((t) => t.id === tab.id) || tab;
        img.replaceWith(isTabLoading(latest) ? makeLoadingIndicator() : makeFavFallback(latest));
      });
      return img;
    }
    return makeFavFallback(tab);
  }

  function makeFavFallback(tab) {
    const wrap = document.createElement('div');
    if (tab && tab.url && tab.url.startsWith('about:')) {
      wrap.className = 'fav-fallback about-fav';
      wrap.appendChild(makeAboutSvg(tab.url));
      return wrap;
    }
    if (tab && tab.url && tab.url.startsWith('moz-extension:')) {
      wrap.className = 'fav-fallback about-fav';
      wrap.appendChild(makeNativeIconSvg('extension'));
      return wrap;
    }
    wrap.className = 'fav-fallback';
    wrap.appendChild(makeDefaultFaviconSvg());
    return wrap;
  }

  function syncCardFavicon(card, tab) {
    const bar = card.querySelector('.card-bar');
    const oldFav = bar && bar.querySelector('.fav, .fav-fallback, .fav-loading');
    if (!oldFav) return;

    if (isTabLoading(tab)) {
      if (oldFav.classList.contains('fav-loading')) return;
      oldFav.replaceWith(makeLoadingIndicator());
      return;
    }

    if (oldFav.classList.contains('fav') && isValidImageUrl(tab.favIconUrl) && oldFav.src === tab.favIconUrl) {
      return;
    }

    oldFav.replaceWith(makeFavNode(tab));
  }

  function updateAudioButton(btn, tab) {
    const isMuted = Boolean(tab.mutedInfo && tab.mutedInfo.muted);
    const isAudible = Boolean(tab.audible);

    btn.replaceChildren();
    if (!isAudible && !isMuted) {
      btn.hidden = true;
      btn.className = 'btn-audio';
      btn.title = '';
      return;
    }

    btn.hidden = false;
    if (isMuted) {
      btn.className = 'btn-audio muted';
      btn.title = t('audioMutedTooltip');
      btn.setAttribute('aria-label', t('unmuteAriaLabel'));
      btn.appendChild(makeSpeakerMutedSvg());
    } else {
      btn.className = 'btn-audio playing';
      btn.title = t('audioPlayingTooltip');
      btn.setAttribute('aria-label', t('muteAriaLabel'));
      btn.appendChild(makeSpeakerPlayingSvg());
    }
  }

  function buildPlaceholder(tab) {
    const ph = document.createElement('div');
    const isAbout = Boolean(tab.url && tab.url.startsWith('about:'));
    const isExtension = Boolean(tab.url && tab.url.startsWith('moz-extension:'));
    ph.className = isAbout || isExtension ? 'placeholder about-placeholder' : 'placeholder';

    const makePlaceholderGlobe = () => {
      const iconWrap = document.createElement('div');
      iconWrap.className = 'placeholder-fallback-icon';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.appendChild(makeDefaultFaviconSvg());
      return iconWrap;
    };

    if (isAbout) {
      const badge = document.createElement('div');
      badge.className = 'placeholder-icon';
      badge.appendChild(makeAboutSvg(tab.url));
      ph.appendChild(badge);
    } else if (isExtension) {
      const badge = document.createElement('div');
      badge.className = 'placeholder-icon';
      if (isValidImageUrl(tab.favIconUrl)) {
        const fi = document.createElement('img');
        fi.src = tab.favIconUrl;
        fi.alt = '';
        fi.draggable = false;
        fi.addEventListener('error', () => fi.replaceWith(makeNativeIconSvg('extension')));
        badge.appendChild(fi);
      } else {
        badge.appendChild(makeNativeIconSvg('extension'));
      }
      ph.appendChild(badge);
    } else if (isValidImageUrl(tab.favIconUrl)) {
      const fi = document.createElement('img');
      fi.src = tab.favIconUrl;
      fi.alt = '';
      fi.draggable = false;
      fi.addEventListener('error', () => fi.replaceWith(makePlaceholderGlobe()));
      ph.appendChild(fi);
    } else {
      ph.appendChild(makePlaceholderGlobe());
    }

    const label = document.createElement('span');
    label.className = 'placeholder-label';
    label.textContent = getPlaceholderLabel(tab);
    ph.appendChild(label);
    return ph;
  }

  function buildCard(tab, idx, animate) {
    const card = document.createElement('div');
    card.className = 'card' + (tab.active ? ' active' : '');
    card.dataset.tabId = String(tab.id);
    card.setAttribute('role', 'gridcell');
    if (animate) {
      card.style.animationDelay = Math.min(idx * 16, 200) + 'ms';
    } else {
      card.style.animation = 'none';
    }

    // 1. Card Top Titlebar
    const bar = document.createElement('div');
    bar.className = 'card-bar';

    bar.appendChild(makeFavNode(tab));

    if (tab.pinned) {
      bar.appendChild(makePinSvg());
    }

    const ttl = document.createElement('span');
    ttl.className = 'ttl';
    ttl.textContent = tab.title || tab.url || t('newTabPage');
    bar.appendChild(ttl);

    // Close tab button
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-close-tab';
    closeBtn.title = t('closeTab');
    closeBtn.setAttribute('aria-label', t('closeTab'));
    closeBtn.appendChild(makeCloseSvg());
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      closeTab(tab.id, card);
    });
    bar.appendChild(closeBtn);

    // 2. Preview Area
    const preview = document.createElement('div');
    preview.className = 'preview';

    const cachedUrl = getCachedThumbnail(tab);
    if (cachedUrl) {
      const img = document.createElement('img');
      img.className = 'thumb';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = cachedUrl;
      img.alt = '';
      img.draggable = false;
      preview.appendChild(img);
    } else if (canCapture(tab) && !isInProcessInternalUrl(tab.url)) {
      const shim = document.createElement('div');
      shim.className = 'shimmer';
      preview.appendChild(shim);
    } else {
      preview.appendChild(buildPlaceholder(tab));
    }

    if (tab.discarded) {
      const badge = document.createElement('span');
      badge.className = 'discarded-badge';
      badge.textContent = t('discardedBadge');
      preview.appendChild(badge);
    }

    // 3. Firefox-native style Audio Playing / Mute Badge at bottom-right of card
    const audioBtn = document.createElement('button');
    audioBtn.type = 'button';
    audioBtn.className = 'btn-audio';
    updateAudioButton(audioBtn, tab);
    audioBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      toggleMute(tab.id);
    });

    card.appendChild(bar);
    card.appendChild(preview);
    card.appendChild(audioBtn);

    // Click to switch tab (ignored right after a drag reorder)
    card.addEventListener('click', () => {
      if (Date.now() < suppressClickUntil) return;
      activateTab(tab.id);
    });

    // Middle-click to close tab (prevent default autoscroll)
    card.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    card.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        closeTab(tab.id, card);
      }
    });

    return card;
  }

  function buildNewTabCard() {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card-new-tab';
    card.title = t('newTabTitle');
    card.setAttribute('aria-label', t('newTab'));

    const circle = document.createElement('div');
    circle.className = 'plus-circle';
    circle.appendChild(makePlusSvg());

    const text = document.createElement('span');
    text.textContent = t('newTab');

    card.appendChild(circle);
    card.appendChild(text);
    card.addEventListener('click', createNewTab);
    return card;
  }

  function render(tabs, { animate = false } = {}) {
    filteredTabs = tabs;
    focusedIdx = -1;
    const isFiltering = searchEl.value.trim().length > 0;
    updateCount(tabs.length, allTabs.length, isFiltering);

    gridEl.replaceChildren();

    if (tabs.length === 0) {
      const empty = document.createElement('div');
      empty.id = 'empty';
      empty.appendChild(makeEmptySearchSvg());
      const p = document.createElement('p');
      p.textContent = isFiltering ? t('emptySearch') : t('emptyWindow');
      empty.appendChild(p);
      gridEl.appendChild(empty);
      setupVisibilityObserver();
      return;
    }

    const frag = document.createDocumentFragment();
    const shouldAnimate = animate && tabs.length <= 48;
    const pinnedTabs = tabs.filter((tab) => tab.pinned);
    const regularTabs = tabs.filter((tab) => !tab.pinned);

    let animIdx = 0;
    pinnedTabs.forEach((tab) => {
      frag.appendChild(buildCard(tab, animIdx++, shouldAnimate));
    });

    if (pinnedTabs.length > 0 && (regularTabs.length > 0 || !isFiltering)) {
      const divider = document.createElement('div');
      divider.className = 'pinned-divider';
      divider.setAttribute('role', 'separator');
      frag.appendChild(divider);
    }

    regularTabs.forEach((tab) => {
      frag.appendChild(buildCard(tab, animIdx++, shouldAnimate));
    });

    if (!isFiltering) {
      frag.appendChild(buildNewTabCard());
    }

    gridEl.appendChild(frag);
    setupVisibilityObserver();
  }

  function updateCount(shown, total, filtered) {
    if (filtered) {
      countEl.textContent = t('tabCountFiltered', [String(shown), String(total)]);
      return;
    }
    const pinnedCount = allTabs.filter((tab) => tab.pinned).length;
    if (pinnedCount > 0) {
      countEl.textContent = total === 1
        ? t('tabCountSinglePinned', [String(pinnedCount)])
        : t('tabCountPluralPinned', [String(total), String(pinnedCount)]);
    } else if (total === 1) {
      countEl.textContent = t('tabCountSingle');
    } else {
      countEl.textContent = t('tabCountPlural', [String(total)]);
    }
  }

  // ── On-Open & Visibility Capture Queue ─────────────────────────────────────
  function setupVisibilityObserver() {
    if (captureObserver) captureObserver.disconnect();
    visibleTabIds.clear();

    captureObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const tabId = Number(entry.target.dataset.tabId);
          if (!tabId) continue;

          if (entry.isIntersecting) {
            visibleTabIds.add(tabId);
            const tab = allTabs.find((t) => t.id === tabId);
            if (tab && canCapture(tab) && !capturedThisOpen.has(tabId)) {
              const highPriority = Boolean(tab.active || tab.audible);
              enqueueCapture(tabId, highPriority);
            }
          } else {
            if (tooltipTabId === tabId) hideTabTooltip();
            visibleTabIds.delete(tabId);
          }
        }
      },
      {
        root: gridWrap,
        rootMargin: '140px 0px',
        threshold: 0.01,
      }
    );

    gridEl.querySelectorAll('.card[data-tab-id]').forEach((card) => {
      captureObserver.observe(card);
    });
  }

  function enqueueCapture(tabId, highPriority = false) {
    if (inFlightTabIds.has(tabId) || queuedTabIds.has(tabId)) return;
    queuedTabIds.add(tabId);
    if (highPriority) {
      priorityQueue.push(tabId);
    } else {
      normalQueue.push(tabId);
    }
    pumpCaptureQueue();
  }

  function pumpCaptureQueue() {
    while (activeCaptures < MAX_CONCURRENT_CAPTURES) {
      const nextId = priorityQueue.length > 0 ? priorityQueue.shift() : normalQueue.shift();
      if (nextId === undefined) break;
      queuedTabIds.delete(nextId);
      runCapture(nextId);
    }
  }

  async function runCapture(tabId) {
    const tab = allTabs.find((t) => t.id === tabId);
    if (!tab || !canCapture(tab)) return;

    inFlightTabIds.add(tabId);
    activeCaptures++;

    try {
      const dataUrl = await captureTabImage(tab, getCaptureOptions());
      capturedThisOpen.add(tabId);

      if (dataUrl && dataUrl.startsWith('data:image/')) {
        tabCache.set(tabId, dataUrl);
        applyThumbnail(tabId, dataUrl);

        browser.runtime
          .sendMessage({
            type: 'CACHE_UPDATE',
            tabId,
            url: tab.url || '',
            dataUrl,
            incognito: Boolean(tab.incognito),
          })
          .catch(() => {});
      } else {
        tabCache.delete(tabId);
        browser.runtime
          .sendMessage({ type: 'CACHE_DELETE', tabId, url: tab.url || '', dropUrl: true })
          .catch(() => {});
        showFallbackPlaceholder(tabId, tab, true);
      }
    } catch (_) {
      capturedThisOpen.add(tabId);
      // Fallback to placeholder only if no image is shown yet
      showFallbackPlaceholder(tabId, tab);
    } finally {
      inFlightTabIds.delete(tabId);
      activeCaptures--;
      pumpCaptureQueue();
    }
  }

  function applyThumbnail(tabId, dataUrl) {
    const card = gridEl.querySelector(`.card[data-tab-id="${tabId}"]`);
    if (!card) return;
    const preview = card.querySelector('.preview');
    if (!preview) return;

    const existingImg = preview.querySelector('img.thumb');
    if (existingImg) {
      // Flicker-free in-place swap
      if (existingImg.src !== dataUrl) {
        existingImg.src = dataUrl;
      }
      return;
    }

    const img = document.createElement('img');
    img.className = 'thumb';
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    img.addEventListener('load', () => {
      preview.querySelectorAll('.shimmer, .placeholder').forEach((n) => n.remove());
    });
    img.src = dataUrl;
    preview.prepend(img);
  }

  // ── Tab Actions ────────────────────────────────────────────────────────────
  async function activateTab(tabId) {
    try {
      await browser.tabs.update(tabId, { active: true });
      window.close();
    } catch (_) {}
  }

  async function createNewTab() {
    try {
      await browser.tabs.create({ active: true });
      window.close();
    } catch (_) {}
  }

  async function createNewTabAfter(tab) {
    try {
      const pinnedCount = allTabs.filter((t) => t.pinned).length;
      const currentIdx = allTabs.findIndex((t) => t.id === tab.id);
      const baseIndex = currentIdx !== -1 ? currentIdx : tab.index;
      const targetIndex = tab.pinned ? pinnedCount : baseIndex + 1;
      await browser.tabs.create({ index: targetIndex, active: true });
      window.close();
    } catch (_) {}
  }

  async function reloadTab(tabId) {
    try {
      capturedThisOpen.delete(tabId);
      await browser.tabs.reload(tabId);
    } catch (_) {}
  }

  async function unloadTab(tabId) {
    const tab = allTabs.find((t) => t.id === tabId);
    if (!tab || tab.active || tab.discarded) return;
    try {
      await browser.tabs.discard(tabId);
    } catch (_) {}
  }

  async function duplicateTab(tabId) {
    try {
      const srcThumb = tabCache.get(tabId);
      const dup = await browser.tabs.duplicate(tabId, { active: false });
      if (dup && srcThumb) {
        tabCache.set(dup.id, srcThumb);
      }
      allTabs = await browser.tabs.query({ currentWindow: true });
      applySearchFilter();
    } catch (_) {}
  }

  function syncCardPinIcon(cardEl, isPinned) {
    if (!cardEl) return;
    const bar = cardEl.querySelector('.card-bar');
    if (!bar) return;
    const existingPin = bar.querySelector('.pin-icon');
    if (isPinned && !existingPin) {
      const ttl = bar.querySelector('.ttl');
      bar.insertBefore(makePinSvg(), ttl);
    } else if (!isPinned && existingPin) {
      existingPin.remove();
    }
  }

  async function togglePin(tabId) {
    const tab = allTabs.find((t) => t.id === tabId);
    if (!tab) return;
    const nextPinned = !Boolean(tab.pinned);

    internalPinTabId = tabId;
    internalMoveTabId = tabId;
    try {
      await browser.tabs.update(tabId, { pinned: nextPinned });
      allTabs = await browser.tabs.query({ currentWindow: true });
      applySearchFilter();
    } catch (_) {
    } finally {
      setTimeout(() => {
        if (internalPinTabId === tabId) internalPinTabId = null;
        if (internalMoveTabId === tabId) internalMoveTabId = null;
      }, 160);
    }
  }

  async function toggleMute(tabId) {
    const tab = allTabs.find((t) => t.id === tabId);
    if (!tab) return;
    const currentlyMuted = Boolean(tab.mutedInfo && tab.mutedInfo.muted);
    const nextMuted = !currentlyMuted;

    // Optimistic UI update
    tab.mutedInfo = { ...(tab.mutedInfo || {}), muted: nextMuted };
    const card = gridEl.querySelector(`.card[data-tab-id="${tabId}"]`);
    const btn = card && card.querySelector('.btn-audio');
    if (btn) updateAudioButton(btn, tab);

    try {
      const updated = await browser.tabs.update(tabId, { muted: nextMuted });
      if (updated) {
        Object.assign(tab, updated);
        if (btn) updateAudioButton(btn, tab);
      }
    } catch (_) {}
  }

  async function closeTab(tabId, cardEl) {
    if (!cardEl || cardEl.classList.contains('closing')) return;
    cardEl.classList.add('closing');

    await new Promise((resolve) => setTimeout(resolve, 145));

    try {
      const closingTab = allTabs.find((t) => t.id === tabId);
      await browser.tabs.remove(tabId);
      removeTabFromUI(tabId, closingTab ? closingTab.url : null);
    } catch (_) {
      cardEl.classList.remove('closing');
    }
  }

  function removeTabFromUI(tabId, url) {
    const card = gridEl.querySelector(`.card[data-tab-id="${tabId}"]`);
    if (card) card.remove();

    if (tooltipTabId === tabId) hideTabTooltip();
    visibleTabIds.delete(tabId);
    capturedThisOpen.delete(tabId);
    tabCache.delete(tabId);

    if (url) {
      browser.runtime.sendMessage({ type: 'CACHE_DELETE', tabId, url }).catch(() => {});
    }

    const removedFilteredIdx = filteredTabs.findIndex((t) => t.id === tabId);
    allTabs = allTabs.filter((t) => t.id !== tabId);
    filteredTabs = filteredTabs.filter((t) => t.id !== tabId);

    // Remove pinned divider if no pinned tabs remain
    if (!filteredTabs.some((t) => t.pinned)) {
      const divider = gridEl.querySelector('.pinned-divider');
      if (divider) divider.remove();
    }

    const isFiltering = searchEl.value.trim().length > 0;
    updateCount(filteredTabs.length, allTabs.length, isFiltering);

    if (filteredTabs.length === 0) {
      render([], { animate: false });
    } else if (focusedIdx >= 0 && removedFilteredIdx !== -1) {
      const nextFocus = removedFilteredIdx < focusedIdx
        ? focusedIdx - 1
        : Math.min(focusedIdx, filteredTabs.length - 1);
      setFocus(nextFocus);
    }
  }

  // ── Live Browser Tab Event Sync ────────────────────────────────────────────
  function onTabUpdated(tabId, changeInfo, updatedTab) {
    if (currentWindowId !== null && updatedTab.windowId !== currentWindowId) return;
    const idx = allTabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;

    allTabs[idx] = updatedTab;
    const fIdx = filteredTabs.findIndex((t) => t.id === tabId);
    if (fIdx !== -1) filteredTabs[fIdx] = updatedTab;

    const card = gridEl.querySelector(`.card[data-tab-id="${tabId}"]`);
    if (!card) return;

    if (changeInfo.title !== undefined) {
      const ttl = card.querySelector('.ttl');
      if (ttl) {
        ttl.textContent = updatedTab.title || updatedTab.url || t('newTabPage');
      }
    }

    if (tooltipTabId === tabId && tooltipEl.classList.contains('visible')) {
      tooltipTitleEl.textContent = updatedTab.title || updatedTab.url || t('newTabPage');
      tooltipUrlEl.textContent = updatedTab.url || '';
      tooltipUrlEl.hidden = !updatedTab.url;
    }

    if (
      changeInfo.status !== undefined ||
      changeInfo.favIconUrl !== undefined ||
      changeInfo.url !== undefined ||
      changeInfo.discarded !== undefined
    ) {
      syncCardFavicon(card, updatedTab);
    }

    if (
      (changeInfo.title !== undefined || changeInfo.favIconUrl !== undefined || changeInfo.url !== undefined) &&
      updatedTab.url &&
      (updatedTab.url.startsWith('moz-extension:') || updatedTab.url.startsWith('about:'))
    ) {
      const preview = card.querySelector('.preview');
      if (preview && !preview.querySelector('img.thumb') && preview.querySelector('.placeholder')) {
        const badge = preview.querySelector('.discarded-badge');
        preview.replaceChildren(buildPlaceholder(updatedTab));
        if (badge) preview.appendChild(badge);
      }
    }

    if (changeInfo.audible !== undefined || changeInfo.mutedInfo !== undefined) {
      const btn = card.querySelector('.btn-audio');
      if (btn) updateAudioButton(btn, updatedTab);
    }

    if (changeInfo.pinned !== undefined) {
      if (internalPinTabId === tabId) return;
      allTabs.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || a.index - b.index);
      applySearchFilter();
      return;
    }

    if (changeInfo.discarded !== undefined) {
      const preview = card.querySelector('.preview');
      if (preview) {
        const existingBadge = preview.querySelector('.discarded-badge');
        if (updatedTab.discarded && !existingBadge) {
          const badge = document.createElement('span');
          badge.className = 'discarded-badge';
          badge.textContent = t('discardedBadge');
          preview.appendChild(badge);
        } else if (!updatedTab.discarded && existingBadge) {
          existingBadge.remove();
        }
      }
    }

    if (
      (changeInfo.status === 'complete' || (changeInfo.url && updatedTab.status === 'complete')) &&
      canCapture(updatedTab) &&
      visibleTabIds.has(tabId)
    ) {
      enqueueCapture(tabId, Boolean(updatedTab.active));
    }
  }

  function onTabRemoved(tabId, removeInfo) {
    if (currentWindowId !== null && removeInfo.windowId !== currentWindowId) return;
    if (allTabs.some((t) => t.id === tabId)) {
      removeTabFromUI(tabId, null);
    }
  }

  function onTabActivated(activeInfo) {
    if (currentWindowId !== null && activeInfo.windowId !== currentWindowId) return;
    allTabs.forEach((t) => {
      t.active = t.id === activeInfo.tabId;
    });
    gridEl.querySelectorAll('.card[data-tab-id]').forEach((card) => {
      card.classList.toggle('active', Number(card.dataset.tabId) === activeInfo.tabId);
    });
  }

  function onTabCreated(tab) {
    if (currentWindowId !== null && tab.windowId !== currentWindowId) return;
    if (allTabs.some((t) => t.id === tab.id)) return;
    const insertAt = typeof tab.index === 'number' ? Math.max(0, Math.min(tab.index, allTabs.length)) : allTabs.length;
    allTabs.splice(insertAt, 0, tab);
    applySearchFilter();
  }

  function onTabMoved(tabId, moveInfo) {
    if (currentWindowId !== null && moveInfo.windowId !== currentWindowId) return;
    if (internalMoveTabId === tabId) return;
    const oldIdx = allTabs.findIndex((t) => t.id === tabId);
    if (oldIdx === -1) return;
    const [moved] = allTabs.splice(oldIdx, 1);
    const targetIdx = Math.max(0, Math.min(moveInfo.toIndex, allTabs.length));
    allTabs.splice(targetIdx, 0, moved);
    applySearchFilter();
  }

  // ── Search & Filtering ─────────────────────────────────────────────────────
  function applySearchFilter() {
    const q = searchEl.value.trim().toLowerCase();
    btnSearchClear.hidden = q.length === 0;
    const res = q
      ? allTabs.filter(
          (t) =>
            (t.title || '').toLowerCase().includes(q) ||
            (t.url || '').toLowerCase().includes(q)
        )
      : allTabs;
    render(res, { animate: false });
  }

  let searchDebounceTimer = null;

  searchEl.addEventListener('input', () => {
    const q = searchEl.value.trim();
    btnSearchClear.hidden = q.length === 0;
    clearTimeout(searchDebounceTimer);

    if (q.length === 0 || allTabs.length <= 36) {
      applySearchFilter();
      return;
    }

    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      applySearchFilter();
    }, 75);
  });

  btnSearchClear.addEventListener('click', () => {
    clearTimeout(searchDebounceTimer);
    searchEl.value = '';
    applySearchFilter();
    searchEl.focus();
  });

  // ── Keyboard Navigation ────────────────────────────────────────────────────
  function getTabCards() {
    return [...gridEl.querySelectorAll('.card[data-tab-id]')];
  }

  function setFocus(idx) {
    const cs = getTabCards();
    cs.forEach((c) => c.classList.remove('focused'));
    if (!cs.length) {
      focusedIdx = -1;
      return;
    }
    focusedIdx = Math.max(0, Math.min(idx, cs.length - 1));
    const card = cs[focusedIdx];
    if (card) {
      card.classList.add('focused');
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function moveFocus(dx, dy) {
    const cs = getTabCards();
    if (!cs.length) return;
    if (focusedIdx < 0) {
      const activeIndex = filteredTabs.findIndex((t) => t.active);
      setFocus(activeIndex >= 0 ? activeIndex : 0);
      return;
    }

    if (dy === 0) {
      setFocus(focusedIdx + dx);
      return;
    }

    // Geometry-aware vertical navigation (handles partial pinned row above divider)
    const curRect = cs[focusedIdx].getBoundingClientRect();
    const curCx = curRect.left + curRect.width / 2;
    const curCy = curRect.top + curRect.height / 2;

    let bestIdx = -1;
    let bestRowDist = Infinity;
    let bestColDist = Infinity;

    for (let i = 0; i < cs.length; i++) {
      if (i === focusedIdx) continue;
      const r = cs[i].getBoundingClientRect();
      const cy = r.top + r.height / 2;
      const vDiff = cy - curCy;

      if (dy > 0 && vDiff <= 12) continue;
      if (dy < 0 && vDiff >= -12) continue;

      const rowDist = Math.abs(vDiff);
      const colDist = Math.abs(r.left + r.width / 2 - curCx);

      if (rowDist < bestRowDist - 12 || (Math.abs(rowDist - bestRowDist) <= 12 && colDist < bestColDist)) {
        bestRowDist = rowDist;
        bestColDist = colDist;
        bestIdx = i;
      }
    }

    if (bestIdx !== -1) setFocus(bestIdx);
  }

  document.addEventListener('keydown', (e) => {
    if (cardMenuEl.classList.contains('open')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeCardMenu();
      }
      return;
    }

    if (settingsEl.classList.contains('open')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSettings();
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      if (searchEl.value) {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = null;
        searchEl.value = '';
        applySearchFilter();
        return;
      }
      window.close();
      return;
    }

    if (e.ctrlKey || e.altKey || e.metaKey) return;

    const inSearch = document.activeElement === searchEl;
    const onButton = Boolean(
      document.activeElement &&
      typeof document.activeElement.closest === 'function' &&
      document.activeElement.closest('button')
    );
    const k = e.key;

    if (k === 'ArrowLeft' && (!inSearch || searchEl.selectionStart === 0)) {
      e.preventDefault();
      if (inSearch) searchEl.blur();
      moveFocus(-1, 0);
      return;
    }
    if (k === 'ArrowRight' && (!inSearch || searchEl.selectionEnd === searchEl.value.length)) {
      e.preventDefault();
      if (inSearch) searchEl.blur();
      moveFocus(1, 0);
      return;
    }
    if (k === 'ArrowUp') {
      e.preventDefault();
      if (inSearch) searchEl.blur();
      moveFocus(0, -1);
      return;
    }
    if (k === 'ArrowDown') {
      e.preventDefault();
      if (inSearch) searchEl.blur();
      moveFocus(0, 1);
      return;
    }

    if (k === 'Enter') {
      if (onButton) return;
      e.preventDefault();
      if (focusedIdx >= 0 && filteredTabs[focusedIdx]) {
        activateTab(filteredTabs[focusedIdx].id);
      } else if (filteredTabs.length > 0) {
        activateTab(filteredTabs[0].id);
      }
      return;
    }

    if (inSearch) return;

    // Mute/unmute focused tab
    if (k === 'm' || k === 'M') {
      e.preventDefault();
      if (focusedIdx >= 0 && filteredTabs[focusedIdx]) {
        toggleMute(filteredTabs[focusedIdx].id);
      }
      return;
    }

    // Pin/unpin focused tab
    if (k === 'p' || k === 'P') {
      e.preventDefault();
      if (focusedIdx >= 0 && filteredTabs[focusedIdx]) {
        togglePin(filteredTabs[focusedIdx].id);
      }
      return;
    }

    // New tab
    if (k === 'n' || k === 'N' || k === '+') {
      e.preventDefault();
      createNewTab();
      return;
    }

    // Close focused tab
    if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      if (focusedIdx >= 0 && filteredTabs[focusedIdx]) {
        const card = getTabCards()[focusedIdx];
        if (card) closeTab(filteredTabs[focusedIdx].id, card);
      }
      return;
    }

    // Space activates focused tab
    if (k === ' ' && !onButton && focusedIdx >= 0 && filteredTabs[focusedIdx]) {
      e.preventDefault();
      activateTab(filteredTabs[focusedIdx].id);
      return;
    }

    // Any other printable character focuses search box directly
    if (k.length === 1 && k !== ' ') {
      searchEl.focus();
    }
  });

  // ── Card Context Menu (Firefox Native Tab Menu Order) ─────────────────────
  function closeCardMenu() {
    if (!cardMenuEl.classList.contains('open')) return;
    cardMenuEl.classList.remove('open');
    cardMenuEl.setAttribute('aria-hidden', 'true');
  }

  function makeMenuItem(iconSvg, label, onClick, { danger = false, disabled = false } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-item' + (danger ? ' danger' : '');
    btn.disabled = disabled;
    btn.setAttribute('role', 'menuitem');
    btn.appendChild(iconSvg);
    const span = document.createElement('span');
    span.textContent = label;
    btn.appendChild(span);
    if (!disabled) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeCardMenu();
        onClick();
      });
    }
    return btn;
  }

  function makeMenuSep() {
    const sep = document.createElement('div');
    sep.className = 'menu-sep';
    sep.setAttribute('role', 'separator');
    return sep;
  }

  function openCardMenu(tabId, card, clientX, clientY) {
    const tab = allTabs.find((t) => t.id === tabId);
    if (!tab) return;

    hideTabTooltip();
    cardMenuEl.replaceChildren();

    const isPinned = Boolean(tab.pinned);
    const isMuted = Boolean(tab.mutedInfo && tab.mutedInfo.muted);
    const canUnload = !tab.active && !tab.discarded;

    // 1. New Tab to Right
    cardMenuEl.appendChild(
      makeMenuItem(makePlusSvg(), t('menuNewTabRight'), () => createNewTabAfter(tab))
    );

    cardMenuEl.appendChild(makeMenuSep());

    // 2. Reload Tab
    cardMenuEl.appendChild(
      makeMenuItem(makeReloadSvg(), t('menuReloadTab'), () => reloadTab(tabId))
    );

    // 3. Mute / Unmute Tab
    cardMenuEl.appendChild(
      makeMenuItem(
        isMuted ? makeSpeakerPlayingSvg() : makeSpeakerMutedSvg(),
        t(isMuted ? 'menuUnmuteTab' : 'menuMuteTab'),
        () => toggleMute(tabId)
      )
    );

    // 4. Pin / Unpin Tab
    cardMenuEl.appendChild(
      makeMenuItem(
        makePinSvg(),
        t(isPinned ? 'menuUnpinTab' : 'menuPinTab'),
        () => togglePin(tabId)
      )
    );

    // 5. Unload Tab (disabled for active or already discarded tab, matching Firefox)
    cardMenuEl.appendChild(
      makeMenuItem(
        makeUnloadSvg(),
        t('menuUnloadTab'),
        () => unloadTab(tabId),
        { disabled: !canUnload }
      )
    );

    // 6. Duplicate Tab (stays in overview)
    cardMenuEl.appendChild(
      makeMenuItem(makeDuplicateSvg(), t('menuDuplicateTab'), () => duplicateTab(tabId))
    );

    cardMenuEl.appendChild(makeMenuSep());

    // 7. Close Tab
    cardMenuEl.appendChild(
      makeMenuItem(
        makeCloseSvg(),
        t('menuCloseTab'),
        () => closeTab(tabId, card),
        { danger: true }
      )
    );

    // Position inside popup viewport
    const pad = 8;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const menuW = cardMenuEl.offsetWidth || 180;
    const menuH = cardMenuEl.offsetHeight || 256;

    let left = clientX;
    let top = clientY;
    if (left + menuW > vw - pad) left = Math.max(pad, clientX - menuW);
    if (top + menuH > vh - pad) top = Math.max(pad, clientY - menuH);

    cardMenuEl.style.left = `${Math.round(left)}px`;
    cardMenuEl.style.top = `${Math.round(top)}px`;
    cardMenuEl.classList.add('open');
    cardMenuEl.setAttribute('aria-hidden', 'false');
  }

  gridEl.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.card[data-tab-id]');
    if (!card) return;
    e.preventDefault();
    const tabId = Number(card.dataset.tabId);
    openCardMenu(tabId, card, e.clientX, e.clientY);
  });

  cardMenuEl.addEventListener('contextmenu', (e) => e.preventDefault());

  document.addEventListener('pointerdown', (e) => {
    if (cardMenuEl.classList.contains('open') && !e.target.closest('#card-menu')) {
      closeCardMenu();
    }
  });

  gridWrap.addEventListener('scroll', closeCardMenu, { passive: true });

  // ── Drag-to-Reorder & Cross-Divider Pin/Unpin (Pointer + FLIP) ─────────────
  const DRAG_THRESHOLD = 6;
  let suppressClickUntil = 0;
  let internalMoveTabId = null;
  let internalPinTabId = null;
  let dragState = null;

  function applyFlipMove(card, performDomMove) {
    const siblings = [...gridEl.children].filter((el) => el !== card);
    const beforeRects = new Map();
    for (const el of siblings) {
      beforeRects.set(el, el.getBoundingClientRect());
    }

    performDomMove();

    const movedEls = [];
    for (const el of siblings) {
      const before = beforeRects.get(el);
      const after = el.getBoundingClientRect();
      const dx = before.left - after.left;
      const dy = before.top - after.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.transition = 'none';
        el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        movedEls.push(el);
      }
    }

    if (movedEls.length > 0) {
      void gridEl.offsetWidth;
      for (const el of movedEls) {
        el.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = '';
        const cleanup = () => {
          el.style.transition = '';
          el.removeEventListener('transitionend', cleanup);
        };
        el.addEventListener('transitionend', cleanup);
        setTimeout(cleanup, 240);
      }
    }
  }

  function setDragPinnedState(nextPinned) {
    if (!dragState || dragState.currentPinned === nextPinned) return;
    dragState.currentPinned = nextPinned;
    syncCardPinIcon(dragState.ghost, nextPinned);
    const divider = gridEl.querySelector('.pinned-divider');
    if (divider) {
      divider.classList.toggle('active-drop', nextPinned !== dragState.origPinned);
    }
  }

  function isElementBefore(a, b) {
    return Boolean(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
  }

  function updateDragTarget(clientX, clientY) {
    if (!dragState || !dragState.active) return;
    const { card, hasDivider } = dragState;
    const divider = hasDivider ? gridEl.querySelector('.pinned-divider') : null;
    const cards = getTabCards();
    const curIdx = cards.indexOf(card);

    // 1. Direct hit-test against sibling cards
    for (let i = 0; i < cards.length; i++) {
      const candidate = cards[i];
      if (candidate === card) continue;
      const r = candidate.getBoundingClientRect();
      if (clientX >= r.left - 4 && clientX <= r.right + 4 && clientY >= r.top - 4 && clientY <= r.bottom + 4) {
        applyFlipMove(card, () => {
          if (i > curIdx) {
            candidate.after(card);
          } else {
            candidate.before(card);
          }
        });
        dragState.currentIdx = getTabCards().indexOf(card);
        if (divider) {
          setDragPinnedState(isElementBefore(card, divider));
        }
        return;
      }
    }

    // 2. Cross-divider empty-space detection (e.g. empty right side of Row 1 above divider, or below divider)
    if (divider) {
      const dRect = divider.getBoundingClientRect();
      if (clientY < dRect.top - 2 && !dragState.currentPinned) {
        applyFlipMove(card, () => {
          divider.before(card);
        });
        dragState.currentIdx = getTabCards().indexOf(card);
        setDragPinnedState(true);
      } else if (clientY > dRect.bottom + 2 && dragState.currentPinned) {
        applyFlipMove(card, () => {
          divider.after(card);
        });
        dragState.currentIdx = getTabCards().indexOf(card);
        setDragPinnedState(false);
      }
    }
  }

  function runDragAutoScroll() {
    if (!dragState || !dragState.active) return;
    const wrapRect = gridWrap.getBoundingClientRect();
    const edge = 56;
    let speed = 0;

    if (dragState.lastY < wrapRect.top + edge) {
      const ratio = Math.min(1, (wrapRect.top + edge - dragState.lastY) / edge);
      speed = -Math.ceil(ratio * 11);
    } else if (dragState.lastY > wrapRect.bottom - edge) {
      const ratio = Math.min(1, (dragState.lastY - (wrapRect.bottom - edge)) / edge);
      speed = Math.ceil(ratio * 11);
    }

    if (speed !== 0) {
      const prevTop = gridWrap.scrollTop;
      gridWrap.scrollTop += speed;
      if (gridWrap.scrollTop !== prevTop) {
        updateDragTarget(dragState.lastX, dragState.lastY);
      }
    }

    dragState.autoScrollRaf = requestAnimationFrame(runDragAutoScroll);
  }

  function positionDragGhost(ghost, clientX, clientY, offsetX, offsetY) {
    const x = clientX - offsetX;
    const y = clientY - offsetY;
    ghost.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(1.04)`;
  }

  function cleanupDragListeners() {
    window.removeEventListener('pointermove', onDragPointerMove);
    window.removeEventListener('pointerup', onDragPointerUp);
    window.removeEventListener('pointercancel', onDragPointerCancel);
    window.removeEventListener('keydown', onDragKeyDown, true);
  }

  function finishDrag(cancel) {
    if (!dragState) return;
    const state = dragState;
    dragState = null;
    cleanupDragListeners();

    if (state.autoScrollRaf !== null) {
      cancelAnimationFrame(state.autoScrollRaf);
    }

    const divider = gridEl.querySelector('.pinned-divider');
    if (divider) divider.classList.remove('active-drop');

    if (!state.active) return;

    try {
      if (gridEl.hasPointerCapture(state.pointerId)) {
        gridEl.releasePointerCapture(state.pointerId);
      }
    } catch (_) {}

    suppressClickUntil = Date.now() + 260;

    if (cancel) {
      // Restore exact original DOM position (including side of divider)
      if (state.currentIdx !== state.origIdx || state.currentPinned !== state.origPinned) {
        applyFlipMove(state.card, () => {
          const cardsWithout = getTabCards().filter((c) => c !== state.card);
          if (state.origIdx < cardsWithout.length) {
            const targetCard = cardsWithout[state.origIdx];
            if (divider && state.origPinned && !isElementBefore(targetCard, divider)) {
              divider.before(state.card);
            } else {
              targetCard.before(state.card);
            }
          } else if (divider && state.origPinned) {
            divider.before(state.card);
          } else {
            const newTabCard = gridEl.querySelector('.card-new-tab');
            if (newTabCard) newTabCard.before(state.card);
            else gridEl.appendChild(state.card);
          }
        });
        syncCardPinIcon(state.ghost, state.origPinned);
      }
    }

    const finalIdx = getTabCards().indexOf(state.card);
    const finalPinned = cancel ? state.origPinned : state.currentPinned;
    const pinChanged = !cancel && finalPinned !== state.origPinned;
    const indexChanged = !cancel && finalIdx !== state.origIdx;

    if (!cancel) {
      syncCardPinIcon(state.card, finalPinned);
    }

    // Animate ghost smoothly onto target slot before revealing card
    const targetRect = state.card.getBoundingClientRect();
    state.ghost.classList.add('landing');
    state.ghost.style.transform = `translate3d(${targetRect.left.toFixed(1)}px, ${targetRect.top.toFixed(1)}px, 0) scale(1)`;

    const finalizeUI = () => {
      state.ghost.remove();
      state.card.classList.remove('drag-placeholder');
      if (!dragState || !dragState.active) {
        document.body.classList.remove('is-dragging');
      }
      // Cleanly remove divider if the last pinned tab was unpinned
      if (pinChanged && !allTabs.some((t) => t.pinned)) {
        const d = gridEl.querySelector('.pinned-divider');
        if (d) d.remove();
      }
    };
    setTimeout(finalizeUI, 145);

    if (pinChanged || indexChanged) {
      const [movedTab] = allTabs.splice(state.origIdx, 1);
      if (movedTab) {
        movedTab.pinned = finalPinned;
        allTabs.splice(finalIdx, 0, movedTab);
        allTabs.forEach((t, idx) => {
          t.index = idx;
        });
        filteredTabs = [...allTabs];
      }

      if (pinChanged) {
        updateCount(filteredTabs.length, allTabs.length, false);
      }

      internalMoveTabId = state.tabId;
      internalPinTabId = pinChanged ? state.tabId : null;

      (async () => {
        try {
          if (pinChanged) {
            await browser.tabs.update(state.tabId, { pinned: finalPinned });
          }
          await browser.tabs.move(state.tabId, { index: finalIdx });
        } catch (_) {
          try {
            allTabs = await browser.tabs.query({ currentWindow: true });
            applySearchFilter();
          } catch (_) {}
        } finally {
          setTimeout(() => {
            if (internalMoveTabId === state.tabId) internalMoveTabId = null;
            if (internalPinTabId === state.tabId) internalPinTabId = null;
          }, 160);
        }
      })();
    }
  }

  function onDragPointerMove(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    dragState.lastX = e.clientX;
    dragState.lastY = e.clientY;

    if (!dragState.active) {
      const dist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
      if (dist < DRAG_THRESHOLD) return;

      // Activate drag mode
      hideTabTooltip();
      closeCardMenu();
      dragState.active = true;
      document.body.classList.add('is-dragging');
      try {
        gridEl.setPointerCapture(e.pointerId);
      } catch (_) {}

      const rect = dragState.card.getBoundingClientRect();
      dragState.offsetX = dragState.startX - rect.left;
      dragState.offsetY = dragState.startY - rect.top;

      const ghost = dragState.card.cloneNode(true);
      ghost.classList.remove('focused');
      ghost.classList.add('drag-ghost');
      ghost.style.width = `${rect.width.toFixed(1)}px`;
      ghost.style.height = `${rect.height.toFixed(1)}px`;
      positionDragGhost(ghost, e.clientX, e.clientY, dragState.offsetX, dragState.offsetY);
      document.body.appendChild(ghost);
      dragState.ghost = ghost;

      dragState.card.classList.add('drag-placeholder');
      dragState.autoScrollRaf = requestAnimationFrame(runDragAutoScroll);
    }

    positionDragGhost(dragState.ghost, e.clientX, e.clientY, dragState.offsetX, dragState.offsetY);
    updateDragTarget(e.clientX, e.clientY);
  }

  function onDragPointerUp(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    finishDrag(false);
  }

  function onDragPointerCancel(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    finishDrag(true);
  }

  function onDragKeyDown(e) {
    if (dragState && dragState.active && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finishDrag(true);
    }
  }

  gridEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (settingsEl.classList.contains('open')) return;
    if (searchEl.value.trim().length > 0) return; // Disable reorder while filtering
    if (e.target.closest('.btn-audio, .btn-close-tab, .card-new-tab')) return;

    const card = e.target.closest('.card[data-tab-id]');
    if (!card) return;

    const tabId = Number(card.dataset.tabId);
    const origIdx = allTabs.findIndex((t) => t.id === tabId);
    if (origIdx === -1) return;

    const hasDivider = Boolean(gridEl.querySelector('.pinned-divider'));
    if (!hasDivider && allTabs.length <= 1) return;

    const tab = allTabs[origIdx];

    dragState = {
      pointerId: e.pointerId,
      card,
      tabId,
      origIdx,
      currentIdx: origIdx,
      origPinned: Boolean(tab.pinned),
      currentPinned: Boolean(tab.pinned),
      hasDivider,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      offsetX: 0,
      offsetY: 0,
      active: false,
      ghost: null,
      autoScrollRaf: null,
    };

    window.addEventListener('pointermove', onDragPointerMove);
    window.addEventListener('pointerup', onDragPointerUp);
    window.addEventListener('pointercancel', onDragPointerCancel);
    window.addEventListener('keydown', onDragKeyDown, true);
  });

  // ── Hover Tooltip (Title + URL on Dwell) ──────────────────────────────────
  const TOOLTIP_DELAY_MS = 380;
  const TOOLTIP_SWITCH_DELAY_MS = 110;
  let tooltipTimer = null;
  let tooltipTabId = null;
  let tooltipAnchorCard = null;

  function hideTabTooltip() {
    clearTimeout(tooltipTimer);
    tooltipTimer = null;
    tooltipTabId = null;
    tooltipAnchorCard = null;
    tooltipEl.classList.remove('visible');
    tooltipEl.setAttribute('aria-hidden', 'true');
  }

  function positionTabTooltip(card) {
    const rect = card.getBoundingClientRect();
    const pad = 10;
    const gap = 7;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;

    // Measure unscaled tooltip dimensions
    const tipW = tooltipEl.offsetWidth || 280;
    const tipH = tooltipEl.offsetHeight || 56;

    // Center horizontally over card, clamped inside popup viewport
    let left = rect.left + (rect.width - tipW) / 2;
    left = Math.max(pad, Math.min(left, vw - tipW - pad));

    // Prefer below card; flip above if not enough space below
    let top = rect.bottom + gap;
    if (top + tipH > vh - pad) {
      top = rect.top - tipH - gap;
    }
    top = Math.max(pad, Math.min(top, vh - tipH - pad));

    tooltipEl.style.left = `${Math.round(left)}px`;
    tooltipEl.style.top = `${Math.round(top)}px`;
  }

  function showTabTooltipForCard(card) {
    if (!card || !card.isConnected || settingsEl.classList.contains('open')) return;
    const tabId = Number(card.dataset.tabId);
    const tab = allTabs.find((t) => t.id === tabId);
    if (!tab) return;

    tooltipTabId = tabId;
    tooltipAnchorCard = card;
    tooltipTitleEl.textContent = tab.title || tab.url || t('newTabPage');
    const urlText = tab.url || '';
    tooltipUrlEl.textContent = urlText;
    tooltipUrlEl.hidden = !urlText;

    positionTabTooltip(card);
    tooltipEl.classList.add('visible');
    tooltipEl.setAttribute('aria-hidden', 'false');
  }

  gridEl.addEventListener('pointerover', (e) => {
    if ((dragState && dragState.active) || cardMenuEl.classList.contains('open')) return;
    // Don't overlap audio/close button tooltips
    if (e.target.closest('.btn-audio, .btn-close-tab')) {
      hideTabTooltip();
      return;
    }
    const card = e.target.closest('.card[data-tab-id]');
    if (!card) {
      hideTabTooltip();
      return;
    }
    if (card === tooltipAnchorCard && (tooltipEl.classList.contains('visible') || tooltipTimer)) {
      return;
    }

    clearTimeout(tooltipTimer);
    tooltipAnchorCard = card;
    const delay = tooltipEl.classList.contains('visible') ? TOOLTIP_SWITCH_DELAY_MS : TOOLTIP_DELAY_MS;
    tooltipTimer = setTimeout(() => {
      tooltipTimer = null;
      showTabTooltipForCard(card);
    }, delay);
  });

  gridEl.addEventListener('pointerleave', hideTabTooltip);
  gridWrap.addEventListener('scroll', hideTabTooltip, { passive: true });
  gridEl.addEventListener('pointerdown', hideTabTooltip);

  // ── UI Event Wiring ────────────────────────────────────────────────────────
  btnNewTab.addEventListener('click', createNewTab);

  function openSettings() {
    hideTabTooltip();
    closeCardMenu();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (headerEl) headerEl.inert = true;
    gridWrap.inert = true;
    settingsEl.inert = false;
    settingsEl.classList.add('open');
    settingsEl.setAttribute('aria-hidden', 'false');
  }

  function closeSettings() {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    settingsEl.classList.remove('open');
    settingsEl.setAttribute('aria-hidden', 'true');
    settingsEl.inert = true;
    if (headerEl) headerEl.inert = false;
    gridWrap.inert = false;
  }

  btnSettings.addEventListener('click', openSettings);
  settingsBack.addEventListener('click', closeSettings);

  settingsColPills.addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn');
    if (!btn) return;
    setCols(Number(btn.dataset.cols));
  });

  settingsThemePills.addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn');
    if (!btn) return;
    const t = btn.dataset.theme;
    if (!VALID_THEMES.includes(t)) return;
    settings.theme = t;
    applySettingsToUI();
    saveSettings();
  });

  if (settingsAccentPills) {
    settingsAccentPills.addEventListener('click', (e) => {
      const btn = e.target.closest('.pill-btn');
      if (!btn) return;
      const accent = btn.dataset.accent;
      if (!VALID_ACCENTS.includes(accent) || settings.accent === accent) return;
      settings.accent = accent;
      applySettingsToUI();
      saveSettings();
    });
  }

  async function syncGlobalShortcutDisplay() {
    if (!shortcutOpenKey || !browser.commands || typeof browser.commands.getAll !== 'function') return;
    try {
      const commands = await browser.commands.getAll();
      const cmd = commands.find((c) => c.name === '_execute_browser_action');
      if (cmd && typeof cmd.shortcut === 'string') {
        const hasKey = cmd.shortcut.trim().length > 0;
        shortcutOpenKey.textContent = hasKey ? cmd.shortcut : t('shortcutUnset');
        shortcutOpenKey.classList.toggle('kbd-action', !hasKey);
      }
    } catch (_) {}
  }

  linkShortcuts.addEventListener('click', async () => {
    if (browser.commands && typeof browser.commands.openShortcutSettings === 'function') {
      try {
        await browser.commands.openShortcutSettings();
        window.close();
        return;
      } catch (_) {}
    }
    // Fallback for older Firefox (< 137) where openShortcutSettings is unavailable
    try {
      await navigator.clipboard.writeText('about:addons');
      const prev = linkShortcuts.textContent;
      linkShortcuts.textContent = t('copiedAboutAddons');
      setTimeout(() => {
        linkShortcuts.textContent = prev;
      }, 1600);
    } catch (_) {}
  });

  // ── Bootstrap ──────────────────────────────────────────────────────────────
  applyI18n();
  applyInstantCachedSettings();

  async function init() {
    await Promise.all([loadSettings(), detectBrowserVersion()]);
    syncGlobalShortcutDisplay();

    try {
      allTabs = (await browser.tabs.query({ currentWindow: true })) || [];
      if (allTabs.length > 0) {
        currentWindowId = allTabs[0].windowId;
      }
      syncThemeAccent();

      const tabQuery = allTabs.map((t) => ({ id: t.id, url: t.url || '' }));
      const snapshot = await browser.runtime
        .sendMessage({ type: 'CACHE_GET_FOR_TABS', tabs: tabQuery })
        .catch(() => null);

      if (snapshot && snapshot.byTabId) {
        for (const [id, dataUrl] of Object.entries(snapshot.byTabId)) {
          tabCache.set(Number(id), dataUrl);
        }
      }
      if (snapshot && Array.isArray(snapshot.redactedKeys)) {
        for (const key of snapshot.redactedKeys) {
          redactedInternalKeys.add(key);
        }
      }

      render(allTabs, { animate: true });

      // Scroll active tab into view smoothly right on open
      const activeCard = gridEl.querySelector('.card.active');
      if (activeCard) {
        activeCard.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }

      // Listen to live browser tab updates while popup is open
      browser.tabs.onUpdated.addListener(onTabUpdated);
      browser.tabs.onRemoved.addListener(onTabRemoved);
      browser.tabs.onActivated.addListener(onTabActivated);
      browser.tabs.onCreated.addListener(onTabCreated);
      browser.tabs.onMoved.addListener(onTabMoved);
      if (browser.theme && browser.theme.onUpdated) {
        browser.theme.onUpdated.addListener(onBrowserThemeUpdated);
      }
      if (darkSchemeMedia && typeof darkSchemeMedia.addEventListener === 'function') {
        darkSchemeMedia.addEventListener('change', onColorSchemeChanged);
      }
    } catch (err) {
      gridEl.replaceChildren();
      const empty = document.createElement('div');
      empty.id = 'empty';
      const p = document.createElement('p');
      p.textContent = t('loadError');
      empty.appendChild(p);
      gridEl.appendChild(empty);
      console.error('[ShowTabOverview]', err);
    }
  }

  window.addEventListener('unload', () => {
    if (captureObserver) captureObserver.disconnect();
    browser.tabs.onUpdated.removeListener(onTabUpdated);
    browser.tabs.onRemoved.removeListener(onTabRemoved);
    browser.tabs.onActivated.removeListener(onTabActivated);
    browser.tabs.onCreated.removeListener(onTabCreated);
    browser.tabs.onMoved.removeListener(onTabMoved);
    if (browser.theme && browser.theme.onUpdated) {
      browser.theme.onUpdated.removeListener(onBrowserThemeUpdated);
    }
    if (darkSchemeMedia && typeof darkSchemeMedia.removeEventListener === 'function') {
      darkSchemeMedia.removeEventListener('change', onColorSchemeChanged);
    }
  });

  init();
})();

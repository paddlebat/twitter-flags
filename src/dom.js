// Every X/Twitter selector and page parser lives here so selector fixes are
// a one-file job.
window.XF = window.XF || {};
(() => {
  const sel = {
    tweet: 'article[data-testid="tweet"]',
    // "…" button on a tweet. The 2026 mobile redesign has no testids: posts
    // are <article> with id-suffixed parts (-author, -time, -text).
    caret: '[data-testid="caret"], article button[aria-label="More"]',
    userActions: '[data-testid="userActions"]',   // "…" button on a profile header
    dropdown: '[data-testid="Dropdown"]',         // the opened menu
    menuItem: 'div[role="menuitem"]',
    block: '[data-testid="block"]',
    unblock: '[data-testid="unblock"]',
    mute: '[data-testid="mute"]',
    unmute: '[data-testid="unmute"]',
    confirmDialog: '[data-testid="confirmationSheetDialog"]',
    confirmYes: '[data-testid="confirmationSheetConfirm"]',
    confirmNo: '[data-testid="confirmationSheetCancel"]',
    tweetUserName: '[data-testid="User-Name"], article [id$="-author"]',   // name + handle block in a tweet / quote
    profileUserName: '[data-testid="UserName"]',  // name + handle block in a profile header
    userCell: '[data-testid="UserCell"]',         // rows in follower lists, search people, who to follow
    nameGroups: '[data-testid="User-Name"], [data-testid="UserName"], [data-testid="UserCell"], article [id$="-author"]',
    primaryNav: 'header[role="banner"] nav[role="navigation"]',   // left sidebar: Home, Explore, …
    navProfileLink: '[data-testid="AppTabBar_Profile_Link"]',    // template + insertion point
    navAnyLink: 'a[data-testid^="AppTabBar_"]',
    // Mobile account drawer (opened from the avatar). Its menu rows are links
    // with an icon svg; the first one is "Profile", which we insert after.
    // Later entries are fallbacks if that structure changes.
    drawerLink: '[role="dialog"] a[href]:has(svg[data-testid="icon"]), [role="dialog"] nav a[href]:has(svg[data-icon]), a[data-testid="settings"], a[href="/i/bookmarks"], a[href="/settings"]',
    actionItems: '[data-testid="block"], [data-testid="unblock"], [data-testid="mute"], [data-testid="unmute"]',
    layers: '#layers',
    // Profile header buttons on an account you already blocked/muted, e.g. "123-unblock".
    profileUnblock: '[data-testid$="-unblock"], button[aria-label^="Unblock @"]',
    profileUnmute: '[data-testid$="-unmute"], button[aria-label^="Unmute @"]',
    // Follow/Unfollow in a profile header: the account is not blocked.
    profileFollow: '[data-testid$="-follow"], [data-testid$="-unfollow"], button[aria-label^="Follow @"], button[aria-label^="Unfollow @"]',
  };

  // Top-level paths that look like handles but are not profiles.
  const RESERVED = new Set([
    'home', 'explore', 'notifications', 'messages', 'i', 'settings', 'search',
    'compose', 'login', 'logout', 'signup', 'about', 'privacy', 'tos', 'help',
    'jobs', 'download', 'intent', 'hashtag', 'share', 'account', 'lists',
    'bookmarks', 'communities', 'premium', 'premium_sign_up', 'verified', 'topics',
    'grok', 'business', 'en', 'es', 'ja', 'rules', 'who_to_follow', 'connect_people',
    'explore', 'moments', 'places', 'oauth', 'tweets', 'status', 'statuses',
  ]);

  function handleFromPath(pathname) {
    const m = /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(pathname || '');
    if (!m) return null;
    if (RESERVED.has(m[1].toLowerCase())) return null;
    return m[1];
  }

  function handleFromHref(href) {
    try {
      const u = new URL(href, location.origin);
      if (u.origin !== location.origin) return null;
      return handleFromPath(u.pathname);
    } catch {
      return null;
    }
  }

  function handleFromText(text) {
    const m = /@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/.exec(text || '');
    return m ? m[1] : null;
  }

  const PROFILE_TABS = new Set([
    'with_replies', 'media', 'likes', 'highlights', 'articles', 'affiliates', 'superfollows',
  ]);

  function profileHandleFromPath(pathname = location.pathname) {
    const parts = pathname.split('/').filter(Boolean);
    if (!parts.length || parts.length > 2) return null;
    if (parts.length === 2 && !PROFILE_TABS.has(parts[1])) return null;
    return handleFromPath('/' + parts[0]);
  }

  // The "…" button in a profile header. Redesign: a "More" menu button in
  // <main> that is not part of a post.
  function profileActionsButton() {
    const old = document.querySelector(sel.userActions);
    if (old) return old;
    if (!profileHandleFromPath()) return null;
    for (const b of document.querySelectorAll('main button[aria-label="More"][aria-haspopup="menu"]')) {
      if (!b.closest('article, [role="article"], [role="dialog"]')) return b;
    }
    return null;
  }

  // Leaf elements holding a menu/nav row's label text (span or div).
  function labelLeaves(el) {
    return [...el.querySelectorAll('span, div')].filter((s) => !s.children.length && s.textContent.trim());
  }

  function profileHandleFromPage() {
    const el = document.querySelector(sel.profileUserName);
    const fromText = el && handleFromText(el.textContent);
    return fromText || profileHandleFromPath();
  }

  function tweetUrlFromArticle(article) {
    if (!article) return '';
    const t = article.querySelector('a[href*="/status/"] time');
    const a = (t && t.closest('a')) || article.querySelector('a[href*="/status/"][id$="-time"]');
    if (a) {
      try { return new URL(a.getAttribute('href'), location.origin).href; } catch { /* fall through */ }
    }
    // Focal tweet on a status page has no permalink anchor on its timestamp.
    if (article.getAttribute('tabindex') === '-1' && /\/status\/\d+/.test(location.pathname)) {
      return location.origin + location.pathname;
    }
    return '';
  }

  // Badge artwork: circle + symbol in one 16x16 SVG, so the symbol is centred
  // geometrically instead of sitting on a text baseline.
  const BADGE_COLORS = { warning: '#e3b341', positive: '#2e9e5b', neutral: '#7a7f85', blocked: '#8b1a1a', muted: '#a0423b' };
  const BADGE_GLYPHS = {
    warning: '<rect x="7" y="3.5" width="2" height="6" rx="1" fill="#1a1a1a"/><circle cx="8" cy="12" r="1.25" fill="#1a1a1a"/>',
    positive: '<path d="M7 4h2v3h3v2H9v3H7V9H4V7h3z" fill="#fff"/>',
    neutral: '<circle cx="8" cy="8" r="2.4" fill="#fff"/>',
    // Letters as strokes rather than <text>, so they centre the same in every font.
    blocked: '<path d="M5.6 4.5V11.5M5.6 4.5H8.5a1.75 1.75 0 0 1 0 3.5H5.6M5.6 8H8.9a1.75 1.75 0 0 1 0 3.5H5.6" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    muted: '<path d="M4.4 11.5V4.5L8 9.2L11.6 4.5V11.5" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  function badgeSVG(flag, size = 16) {
    const color = BADGE_COLORS[flag] || BADGE_COLORS.neutral;
    const glyph = BADGE_GLYPHS[flag] || BADGE_GLYPHS.neutral;
    return `<svg viewBox="0 0 16 16" width="${size}" height="${size}" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="8" fill="${color}"/>${glyph}</svg>`;
  }

  // Compact outline of a subtree for debugging X's markup on devices without
  // DevTools: tag + the attributes we key on, first bit of own text, no styles.
  function skeleton(el, depth = 0, out = [], max = 18) {
    if (!el || depth > max || out.length > 2500) return out;
    const attrs = [];
    for (const a of ['data-testid', 'role', 'href', 'aria-label', 'id', 'type']) {
      if (el.hasAttribute(a)) attrs.push(`${a}="${el.getAttribute(a).slice(0, 80)}"`);
    }
    // Other data-*/aria-* attributes help once testids are gone.
    for (const { name, value } of el.attributes) {
      if ((name.startsWith('data-') || name.startsWith('aria-')) && !['data-testid', 'aria-label'].includes(name) && attrs.length < 8) {
        attrs.push(`${name}="${value.slice(0, 40)}"`);
      }
    }
    let own = '';
    for (const c of el.childNodes) {
      if (c.nodeType === 3 && c.textContent.trim()) { own = c.textContent.trim().slice(0, 40); break; }
    }
    const tag = el.tagName.toLowerCase();
    if (attrs.length || own || (tag !== 'div' && tag !== 'span')) {
      out.push(' '.repeat(depth) + `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>` + (own ? ` "${own}"` : ''));
    }
    for (const c of el.children) skeleton(c, depth + 1, out, max);
    return out;
  }

  function isOurs(el) {
    return !!(el && el.closest && el.closest('#xf-root, .xf-badge, [data-xf-ui]'));
  }

  XF.dom = {
    sel, handleFromPath, handleFromHref, handleFromText,
    profileHandleFromPath, profileHandleFromPage, profileActionsButton, labelLeaves, tweetUrlFromArticle, isOurs, badgeSVG, skeleton,
  };
})();

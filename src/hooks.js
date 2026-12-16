// Hooks into X's own UI: block/mute detection, "Flag account" menu item,
// and the flag button on profile headers.
window.XF = window.XF || {};
(() => {
  const { sel, handleFromText, tweetUrlFromArticle, profileHandleFromPath, profileHandleFromPage, isOurs } = XF.dom;
  const { FLAGS, norm } = XF.store;

  const FLAG_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18"><path fill="currentColor" d="M5 2h2v20H5z M7 3h11l-2.5 5 2.5 5H7z"/></svg>`;

  // Where the last "…" click came from, so we know which tweet to link.
  const ctx = { article: null, source: null, at: 0 };
  // A Block / Unblock click waiting for its confirmation dialog.
  let pendingBlock = null;
  let pendingUnblock = null;

  function ctxLink() {
    if (ctx.source === 'tweet' && ctx.article && ctx.article.isConnected && Date.now() - ctx.at < 120000) {
      return tweetUrlFromArticle(ctx.article);
    }
    return '';
  }

  function ctxHandle() {
    if (ctx.source === 'tweet' && ctx.article) {
      const g = ctx.article.querySelector(sel.tweetUserName);
      return g ? XF.badges.groupHandle(g) : null;
    }
    if (ctx.source === 'profile') return profileHandleFromPage();
    return null;
  }

  function install() {
    document.addEventListener('click', onClickCapture, true);
  }

  function onClickCapture(e) {
    if (!XF.store.isEnabled()) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t || isOurs(t)) return;
    // Redesign menus/drawers may not show up as fresh nodes; snapshot
    // whatever popup is open shortly after its trigger is tapped.
    if (t.closest('[aria-haspopup], [aria-expanded]')) setTimeout(snapshotOpenPopups, 500);

    const caret = t.closest(sel.caret);
    if (caret) {
      ctx.article = caret.closest('article');
      ctx.source = ctx.article ? 'tweet' : 'other';
      ctx.at = Date.now();
      return;
    }
    const pab = XF.dom.profileActionsButton();
    if (t.closest(sel.userActions) || (pab && pab.contains(t))) {
      ctx.article = null; ctx.source = 'profile'; ctx.at = Date.now();
      return;
    }

    // Unblock from a menu, or the red "Blocked" button on a profile header.
    const unblockEl = t.closest(sel.unblock) || t.closest(sel.profileUnblock)
      || ((t.closest(sel.block) && isUndo(t.closest(sel.block))) ? t.closest(sel.block) : null)
      || labelledRow(t, /^\s*unblock\s+@/i);
    if (unblockEl) {
      pendingUnblock = {
        handle: handleFromText(unblockEl.textContent) || ctxHandle() || profileHandleFromPage(),
        at: Date.now(),
      };
      return;
    }
    const unmuteEl = t.closest(sel.unmute) || t.closest(sel.profileUnmute)
      || ((t.closest(sel.mute) && isUndo(t.closest(sel.mute))) ? t.closest(sel.mute) : null)
      || labelledRow(t, /^\s*unmute\b/i);
    if (unmuteEl) {
      const handle = handleFromText(unmuteEl.textContent) || ctxHandle() || profileHandleFromPage();
      if (handle) setTimeout(() => resetAction(handle, 'muted'), 400);
      return;
    }

    const blockItem = t.closest(sel.block) || labelledRow(t, /^\s*block\s+@/i);
    if (blockItem && !isUndo(blockItem)) {
      const p = pendingBlock = {
        handle: handleFromText(blockItem.textContent) || ctxHandle(),
        link: ctxLink(),
        at: Date.now(),
      };
      // If no confirmation dialog shows up, X blocked straight away.
      setTimeout(() => {
        if (pendingBlock !== p || !p.handle || confirmDialogOpen()) return;
        pendingBlock = null;
        XF.ui.openModal({ handle: p.handle, mode: 'block', link: p.link });
      }, 900);
      return;
    }

    // The tweet "…" menu's Mute row may have no testid, only its "Mute @x" label.
    const muteItem = t.closest(sel.mute) || labelledRow(t, /^\s*mute\s+@/i);
    if (muteItem && !isUndo(muteItem)) {
      const handle = handleFromText(muteItem.textContent) || ctxHandle();
      const link = ctxLink();
      if (handle) setTimeout(() => XF.ui.openModal({ handle, mode: 'mute', link }), 400);
      return;
    }

    if (t.closest(sel.confirmYes) || dialogButton(t, /^(un)?block(\s+@\w+)?$/i)) {
      const u = pendingUnblock;
      pendingUnblock = null;
      if (u && u.handle && Date.now() - u.at < 120000) {
        setTimeout(() => resetAction(u.handle, 'blocked'), 400);
        pendingBlock = null;
        return;
      }
      const p = pendingBlock;
      pendingBlock = null;
      if (p && p.handle && Date.now() - p.at < 120000) {
        setTimeout(() => XF.ui.openModal({ handle: p.handle, mode: 'block', link: p.link }), 400);
      }
      return;
    }
    if (t.closest(sel.confirmNo) || dialogButton(t, /^cancel$/i)) {
      pendingBlock = null;
      pendingUnblock = null;
    }
  }

  // Ask X to close its menu/sheet/drawer. Escape first; then click the
  // backdrop if it is still open. `menuEl` is any element inside the overlay.
  function closeMenus(menuEl) {
    const ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true });
    (document.activeElement || document.body).dispatchEvent(ev);
    setTimeout(() => {
      const inner = (menuEl && menuEl.isConnected) ? menuEl : document.querySelector(sel.dropdown);
      if (!inner) return;
      const layer = inner.closest('#layers > *');
      if (!layer) return;
      for (const d of layer.querySelectorAll('div')) {
        if (d.contains(inner)) continue;
        const cs = getComputedStyle(d);
        if (cs.position === 'fixed' && d.offsetWidth >= innerWidth * 0.9) { d.click(); break; }
      }
    }, 60);
  }

  // A menu offering "Unblock"/"Unmute" proves the account is already blocked or
  // muted. Record that so older blocks get a badge without redoing them.
  // Never overrides a flag the user chose; blocked takes precedence over muted.
  // X may reuse the "block"/"mute" testids and only change the label to
  // "Unblock @x"/"Unmute @x", so check the label as well as the testid.
  const labelledRow = (t, re) => {
    const r = t.closest('[role="menuitem"]');
    return r && re.test(r.textContent || '') ? r : null;
  };
  // Redesign fallback: a menu row labelled "Block @x" / "Unmute @x" etc.
  const actionRowByLabel = (node) => [...node.querySelectorAll('[role="menuitem"]')]
    .find((r) => /^\s*(un)?(block|mute)\s+@/i.test(r.textContent || '')) || null;
  // Redesign confirm dialogs have no testids: match the button label.
  const dialogButton = (t, re) => {
    const b = t.closest('button');
    return b && b.closest('[role="dialog"], [role="alertdialog"]') && re.test((b.textContent || '').trim()) ? b : null;
  };
  // Any visible dialog after tapping Block is taken to be X's confirmation.
  const confirmDialogOpen = () => !!document.querySelector(sel.confirmDialog)
    || [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')]
      .some((d) => !isOurs(d) && d.getClientRects().length);
  const isUndo = (el) => /^\s*un(block|mute)\b/i.test(el.textContent || '');

  function recordExistingAction(menu, handle) {
    // Any menu row labelled "Unblock …"/"Unmute …" counts, whatever its testid.
    const rows = [...menu.querySelectorAll(`${sel.menuItem}, [role="menuitem"], ${sel.actionItems}`)];
    const labelled = (re) => rows.some((r) => re.test(r.textContent || ''));
    const blocked = !!menu.querySelector(sel.unblock) || labelled(/^\s*unblock\b/i);
    const muted = !!menu.querySelector(sel.unmute) || labelled(/^\s*unmute\b/i);
    // A plain "Block …"/"Mute …" row means that action is not in effect any
    // more (undone here, on another device, or in X's settings).
    // Require "@" so "Mute this conversation" doesn't count.
    if (labelled(/^\s*block\s+@/i)) resetAction(handle, 'blocked', true);
    if (labelled(/^\s*mute\s+@/i)) resetAction(handle, 'muted', true);
    recordState(handle, blocked, muted);
  }

  // Undo a blocked/muted entry: keep it as Neutral if it has notes, otherwise
  // remove it. Only touches entries whose flag is exactly that action.
  function resetAction(handle, flag, quiet = false) {
    const cur = XF.store.get(handle);
    if (!cur || cur.flag !== flag) return;
    const word = flag === 'blocked' ? 'block' : 'mute';
    const p = cur.notes.length
      ? XF.store.save({ handle: cur.handle, flag: 'neutral', notes: cur.notes })
      : XF.store.remove(cur.handle);
    p.then(() => XF.ui.toast(cur.notes.length
        ? `@${cur.handle} no longer ${flag}; kept notes as Neutral`
        : `Removed ${word} badge for @${cur.handle}`, quiet ? 2200 : 1800))
      .catch((e) => console.warn('[XF] reset action', e));
  }

  function recordState(handle, blocked, muted) {
    if (!blocked && !muted) return;
    const flag = blocked ? 'blocked' : 'muted';
    const cur = XF.store.get(handle);
    if (cur && (cur.flag === flag || cur.flag === 'blocked' || !['muted'].includes(cur.flag))) return;
    XF.store.save({ handle, flag, notes: cur ? cur.notes : [] })
      .then(() => XF.ui.toast(`Recorded existing ${flag === 'blocked' ? 'block' : 'mute'} for @${handle}`))
      .catch((e) => console.warn('[XF] record existing', e));
  }

  // `dropdown` is the menu container: the desktop dropdown or, on the phone
  // layout, the bottom sheet that holds the same Block/Mute items.
  function injectMenuItem(dropdown) {
    if (dropdown.querySelector('[data-testid="xf-flag"]')) return;
    const actionItem = dropdown.querySelector(sel.actionItems) || actionRowByLabel(dropdown);
    if (!actionItem) return; // not a menu about another account
    const handle = handleFromText(actionItem.textContent) || ctxHandle();
    if (!handle) return;
    recordExistingAction(dropdown, handle);
    const existing = XF.store.get(handle);
    const label = existing ? `Edit flag for @${handle}` : `Flag @${handle}`;

    const template = dropdown.querySelector(sel.menuItem) || dropdown.querySelector('[role="menuitem"]');
    let item;
    if (template) {
      item = template.cloneNode(true);
      item.removeAttribute('id');
      for (const n of item.querySelectorAll('[id]')) n.removeAttribute('id');
      const svg = item.querySelector('svg');
      if (svg) {
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.innerHTML = '<g><path d="M5 2h2v20H5z M7 3h11l-2.5 5 2.5 5H7z"></path></g>';
      }
      const spans = XF.dom.labelLeaves(item);
      if (spans.length) {
        spans[0].textContent = label;
        for (const s of spans.slice(1)) s.remove();
      } else if (!svg) {
        item.textContent = label;
      }
    } else {
      item = document.createElement('div');
      item.setAttribute('role', 'menuitem');
      item.className = 'xf-menu-item--plain';
      item.innerHTML = `${FLAG_SVG}<span></span>`;
      item.querySelector('span').textContent = label;
    }
    item.setAttribute('data-testid', 'xf-flag');
    item.setAttribute('data-xf-ui', '1');
    item.setAttribute('tabindex', '0');
    if (existing) item.classList.add(`xf-menu-item--${existing.flag}`);

    const link = ctxLink();
    const activate = (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenus(dropdown);
      setTimeout(() => XF.ui.openModal({ handle, mode: 'flag', link, existing: XF.store.get(handle) }), 80);
    };
    item.addEventListener('click', activate, true);
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') activate(e); }, true);

    const anchor = actionItem.closest(`${sel.menuItem}, [role="menuitem"]`) || template;
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(item, anchor);
    else dropdown.appendChild(item);
  }

  // Last few overlays X opened (menus, sheets, drawers), as outlines, for the
  // "Copy debug info" button. Lets us see phone markup without DevTools.
  const overlaySnapshots = [];
  function snapshotOverlay(node) {
    // Old layout: overlays render in #layers. Redesign: portals appended to
    // <body>, or anything holding a menu/dialog.
    const layers = document.querySelector(sel.layers);
    let rootEl = null;
    if (layers && layers.contains(node)) rootEl = node.closest('#layers > *') || node;
    else if (node.parentElement === document.body) rootEl = node;
    else if (node.matches('[role="menu"], [role="dialog"], [role="alertdialog"]') || node.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) {
      rootEl = node.closest('[role="menu"], [role="dialog"], [role="alertdialog"]') || node;
    }
    if (!rootEl || rootEl.closest('#xf-root')) return;
    setTimeout(() => { if (rootEl.isConnected) recordSnapshot(rootEl); }, 400);
  }

  // Outline of the page with each <article> reduced to one line, so the
  // report shows the top bar, tabs, profile header and drawer button.
  function trimArticles(root) {
    const out = [];
    // Indent only for elements that print, so wrapper divs don't push lines off-screen.
    const walk = (el, depth) => {
      if (out.length > 600 || depth > 40 || el.id === 'xf-root') return;
      if (el.tagName === 'ARTICLE') { out.push(' '.repeat(depth) + '<article …>'); return; }
      if (el.tagName === 'svg') return;
      const line = XF.dom.skeleton(el, 0, [], 0)[0];
      if (line) out.push(' '.repeat(depth) + line);
      for (const c of el.children) walk(c, line ? depth + 1 : depth);
    };
    walk(root, 0);
    return out;
  }

  function snapshotOpenPopups() {
    for (const m of document.querySelectorAll('[role="menu"], [role="dialog"], [role="alertdialog"]')) {
      if (isOurs(m) || !m.getClientRects().length) continue;
      recordSnapshot(m);
    }
  }
  function recordSnapshot(rootEl) {
    const lines = XF.dom.skeleton(rootEl);
    if (lines.length < 3) return;
    const text = lines.join('\n');
    if (overlaySnapshots.some((o) => o.text === text)) return;
    overlaySnapshots.push({ at: new Date().toISOString(), path: location.pathname, text });
    if (overlaySnapshots.length > 6) overlaySnapshots.shift();
  }

  function debugReport() {
    const parts = [];
    parts.push(`X Account Flags ${chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest().version : '?'}`);
    parts.push(`UA: ${navigator.userAgent}`);
    parts.push(`Viewport: ${innerWidth}x${innerHeight}  path: ${location.pathname}`);
    parts.push(`Sidebar nav: ${!!document.querySelector(sel.primaryNav)}  BottomBar: ${!!document.querySelector('[data-testid="BottomBar"]')}  drawerOk: ${drawerKnownGood()}`);
    // Which of X's test ids are on the page, to spot renamed ones after a redesign.
    const ids = {};
    for (const el of document.querySelectorAll('[data-testid]')) {
      if (isOurs(el)) continue;
      const id = el.getAttribute('data-testid').replace(/^\d+-/, 'N-');
      ids[id] = (ids[id] || 0) + 1;
    }
    parts.push(`Test ids: ${Object.entries(ids).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}×${n}`).join(' ')}`);
    parts.push(`Badges on page: ${document.querySelectorAll('.xf-badge').length}  nav item: ${!!document.getElementById('xf-nav-item')}`);
    const article = document.querySelector('article') || document.querySelector('[role="article"]');
    if (article) parts.push('\n== first post ==\n' + XF.dom.skeleton(article, 0, [], 16).join('\n'));
    // Page chrome (top bar, tabs, bottom bar) with posts collapsed.
    const main = document.querySelector('#react-root') || document.body;
    parts.push('\n== page outline (posts trimmed) ==\n' + trimArticles(main).join('\n'));
    const flagged = [...document.querySelectorAll('a[href]')].find((a) => { const h = XF.dom.handleFromHref(a.href); return h && XF.store.get(h); });
    parts.push(`Flagged account link on page: ${flagged ? flagged.getAttribute('href') : 'none'}`);
    const header = document.querySelector('header[role="banner"]');
    if (header) parts.push('\n== header[role=banner] ==\n' + XF.dom.skeleton(header, 0, [], 8).join('\n'));
    const ua = XF.dom.profileActionsButton();
    if (ua) {
      let box = ua;
      for (let i = 0; i < 4 && box.parentElement; i++) box = box.parentElement;
      parts.push('\n== profile header (around userActions) ==\n' + XF.dom.skeleton(box, 0, [], 10).join('\n'));
    }
    parts.push(`Stored entry for this profile: ${JSON.stringify(XF.store.get(profileHandleFromPage() || '') || null)}`);
    const bottom = document.querySelector('[data-testid="BottomBar"]');
    if (bottom) parts.push('\n== BottomBar ==\n' + XF.dom.skeleton(bottom, 0, [], 8).join('\n'));
    const layers = document.querySelector(sel.layers);
    if (layers && layers.children.length) parts.push('\n== #layers (open now) ==\n' + XF.dom.skeleton(layers, 0, [], 18).join('\n'));
    overlaySnapshots.forEach((s, i) => parts.push(`\n== overlay ${i + 1} at ${s.at} on ${s.path} ==\n${s.text}`));
    return parts.join('\n');
  }

  function onAdded(node) {
    if (node.nodeType !== 1 || isOurs(node)) return;
    try { snapshotOverlay(node); } catch (e) { /* ignore */ }
    // Any Block/Mute item appearing means a menu about another account opened
    // (desktop dropdown or mobile bottom sheet). Inject next to it.
    const action = XF.store.isEnabled() && (node.matches(sel.actionItems) ? node : node.querySelector(sel.actionItems) || actionRowByLabel(node));
    if (action) {
      const menu = action.closest('[role="menu"]') || action.closest(sel.dropdown) || action.parentElement;
      if (menu) { try { injectMenuItem(menu); } catch (e) { console.warn('[XF] menu inject', e); } }
    }
    try { injectDrawerItem(node); } catch (e) { console.warn('[XF] drawer inject', e); }
  }

  // Remember, per device, that the mobile drawer entry has been used, so the
  // floating fallback button can stay hidden there. Set only on a real tap:
  // insertion alone proved unreliable (0.2.1 hid the button with no entry).
  const DRAWER_KEY = 'xf_drawer_used';
  function drawerKnownGood() {
    try { localStorage.removeItem('xf_drawer_ok'); return localStorage.getItem(DRAWER_KEY) === '1'; } catch { return false; }
  }
  function updateLauncherVisibility() {
    const sidebar = document.getElementById('xf-nav-item');
    XF.ui.setLauncherVisible(!(sidebar && sidebar.isConnected) && !drawerKnownGood());
  }

  // Clone a nav/drawer link into a "Flags" entry that opens the manager.
  function makeNavClone(template, label, testid) {
    return relabelLink(template.cloneNode(true), label, testid);
  }

  function relabelLink(item, label, testid) {
    item.removeAttribute('id');
    item.setAttribute('data-testid', testid);
    item.setAttribute('data-xf-ui', '1');
    item.setAttribute('href', '#');
    item.setAttribute('aria-label', 'Account flags');
    item.removeAttribute('aria-current');
    for (const n of item.querySelectorAll('[id]')) n.removeAttribute('id');
    const svg = item.querySelector('svg');
    if (svg) {
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.innerHTML = '<g><path d="M5 2h2v20H5z M7 3h11l-2.5 5 2.5 5H7z"></path></g>';
    }
    const spans = XF.dom.labelLeaves(item);
    if (spans.length) {
      spans[0].textContent = label;
      for (const s of spans.slice(1)) s.remove();
    } else if (!svg) {
      item.textContent = label;
    }
    // Icon-only (collapsed sidebar): keep just the icon; aria-label names it.
    return item;
  }

  // Mobile layout: the account drawer that slides in from the avatar. It is
  // rendered in #layers each time it opens, so this runs on every open.
  function injectDrawerItem(node) {
    // Old layout: inside #layers. Redesign: a [role="dialog"] ("Account menu").
    const layers = document.querySelector(sel.layers);
    let scope = null;
    if (layers && layers.contains(node)) scope = node.closest('#layers > *') || node;
    else scope = node.closest('[role="dialog"]') || node.querySelector('[role="dialog"]');
    if (!scope) return;
    if (scope.querySelector('[data-testid="xf-drawer"]')) return;
    const template = scope.querySelector(sel.drawerLink);
    if (!template || template.closest(sel.primaryNav)) return;
    // Each drawer link sits in its own row wrapper. Climb to the wrapper that
    // is a sibling of the other rows, clone that, and relabel the link inside.
    // Stop when the parent also holds links from other rows.
    let row = template;
    while (row.parentElement && row.parentElement !== scope
      && [...row.parentElement.querySelectorAll('a[href]')].every((a) => row.contains(a))) {
      row = row.parentElement;
    }
    const rowClone = row.cloneNode(true);
    rowClone.setAttribute('data-xf-ui', '1');
    const cloneLink = rowClone.matches('a[href]') ? rowClone : rowClone.querySelector('a[href]');
    const item = relabelLink(cloneLink, 'Flags', 'xf-drawer');
    item.id = 'xf-drawer-item';
    const open = (e) => {
      e.preventDefault(); e.stopPropagation();
      try { localStorage.setItem(DRAWER_KEY, '1'); } catch { /* ignore */ }
      closeMenus(template);
      setTimeout(() => { XF.ui.openManager(); updateLauncherVisibility(); }, 80);
    };
    item.addEventListener('click', open, true);
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); }, true);
    row.parentNode.insertBefore(rowClone, row.nextSibling);
  }

  function ensureProfileButton() {
    const pathHandle = profileHandleFromPath();
    const actions = XF.dom.profileActionsButton();
    const existingBtn = document.getElementById('xf-profile-btn');
    if (!XF.store.isEnabled() || !pathHandle || !actions) { if (existingBtn) existingBtn.remove(); return; }
    const handle = profileHandleFromPage() || pathHandle;
    // The header's own button row shows "Blocked" / an unmute icon for accounts
    // already blocked/muted. Look only in that row, not the timeline below.
    const headerRow = actions.parentElement && actions.parentElement.parentElement;
    if (headerRow) {
      const isBlocked = !!headerRow.querySelector(sel.profileUnblock);
      // A Follow/Unfollow button in the header means the account is not blocked.
      if (!isBlocked && headerRow.querySelector(sel.profileFollow)) {
        resetAction(handle, 'blocked', true);
      }
      recordState(handle, isBlocked, !!headerRow.querySelector(sel.profileUnmute));
    }
    const entry = XF.store.get(handle);
    const flag = entry ? entry.flag : '';
    // Insert beside the outermost wrapper that holds only the "…" button,
    // so the flag button is a sibling in X's flex row.
    let slot = actions;
    while (slot.parentElement && slot.parentElement.children.length === 1 && !slot.parentElement.matches('main')) slot = slot.parentElement;
    if (existingBtn && existingBtn.isConnected && existingBtn.nextElementSibling === slot
        && existingBtn.dataset.handle === norm(handle) && existingBtn.dataset.flag === flag) return;
    if (existingBtn) existingBtn.remove();

    const btn = document.createElement('button');
    btn.id = 'xf-profile-btn';
    btn.type = 'button';
    btn.setAttribute('data-xf-ui', '1');
    btn.className = 'xf-profile-btn' + (entry ? ` xf-profile-btn--${flag}` : '');
    btn.dataset.handle = norm(handle);
    btn.dataset.flag = flag;
    btn.title = entry ? `Edit flag (${FLAGS[flag].label})` : `Flag @${handle}`;
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML = FLAG_SVG;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      XF.ui.openModal({ handle, mode: 'flag', existing: XF.store.get(handle) });
    }, true);
    // Redesign: match the "…" button's size and drop the old layout's margin.
    if (!actions.matches(sel.userActions)) {
      const r = actions.getBoundingClientRect();
      btn.classList.add('xf-profile-btn--fit');
      if (r.width && r.height) { btn.style.width = `${Math.round(r.width)}px`; btn.style.height = `${Math.round(r.height)}px`; }
    }
    slot.parentNode.insertBefore(btn, slot);
  }

  // "Flags" entry in the left sidebar nav, cloned from the Profile link so it
  // picks up X's styling and the icon-only collapse at narrow widths.
  function ensureNavItem() {
    const nav = document.querySelector(sel.primaryNav);
    const existing = document.getElementById('xf-nav-item');
    if (!nav) { if (existing) existing.remove(); updateLauncherVisibility(); return; }
    const template = nav.querySelector(sel.navProfileLink) || nav.querySelector(sel.navAnyLink);
    // X swaps between labelled and icon-only links as the window resizes;
    // rebuild when the template's shape no longer matches our clone.
    const shape = template ? `${!!template.querySelector('svg')}|${!!template.textContent.trim()}` : '';
    if (existing && existing.isConnected && nav.contains(existing) && existing.dataset.xfShape === shape) {
      updateLauncherVisibility(); return;
    }
    if (existing) existing.remove();
    if (!template || !template.querySelector('svg')) { updateLauncherVisibility(); return; }

    const item = makeNavClone(template, 'Flags', 'xf-nav');
    item.id = 'xf-nav-item';
    item.dataset.xfShape = shape;
    const open = (e) => { e.preventDefault(); e.stopPropagation(); XF.ui.openManager(); };
    item.addEventListener('click', open, true);
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); }, true);

    const anchor = nav.querySelector(sel.navProfileLink);
    if (anchor && anchor.parentNode === nav) nav.insertBefore(item, anchor.nextSibling);
    else if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(item, anchor.nextSibling);
    else nav.appendChild(item);
    updateLauncherVisibility();
  }

  XF.hooks = { install, onAdded, ensureProfileButton, ensureNavItem, injectMenuItem, debugReport };
})();

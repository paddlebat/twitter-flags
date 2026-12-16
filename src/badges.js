// Finds account names/handles in X's DOM and places a badge next to flagged ones.
window.XF = window.XF || {};
(() => {
  const { sel, handleFromHref, handleFromText, isOurs } = XF.dom;
  const { FLAGS, norm } = XF.store;

  function makeBadge(entry) {
    const b = document.createElement('span');
    b.className = `xf-badge xf-badge--${entry.flag}`;
    b.dataset.xfHandle = norm(entry.handle);
    b.innerHTML = XF.dom.badgeSVG(entry.flag, 16);
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '0');
    b.setAttribute('aria-label', `${FLAGS[entry.flag].label} flag for @${entry.handle}`);
    return b;
  }

  function groupHandle(group) {
    for (const a of group.querySelectorAll('a[href]')) {
      const h = handleFromHref(a.href);
      if (h) return h;
    }
    return handleFromText(group.textContent);
  }

  // Prefer the display-name link (text not starting with "@") that has no avatar image.
  function anchorForBadge(group, handle) {
    const key = handle.toLowerCase();
    const anchors = [...group.querySelectorAll('a[href]')]
      .filter((a) => (handleFromHref(a.href) || '').toLowerCase() === key && !a.querySelector('img'));
    return anchors.find((a) => !a.textContent.trim().startsWith('@')) || anchors[0] || null;
  }

  // Deepest element whose own text is the display name (profile header has no name link).
  function nameLeaf(group) {
    const walker = document.createTreeWalker(group, NodeFilter.SHOW_ELEMENT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.children.length) continue;
      const t = n.textContent.trim();
      if (t && !t.startsWith('@') && !n.closest('.xf-badge')) return n;
    }
    return null;
  }

  function placeInGroup(group) {
    const handle = groupHandle(group);
    const key = handle ? norm(handle) : '';
    let existingBadge = null;
    for (const b of group.querySelectorAll('.xf-badge')) {
      if (b.closest(sel.nameGroups) === group) { existingBadge = b; break; }
    }
    const entry = key ? XF.store.get(key) : null;
    if (existingBadge) {
      if (entry && existingBadge.dataset.xfHandle === key && existingBadge.classList.contains(`xf-badge--${entry.flag}`)) return;
      existingBadge.remove();
    }
    group.dataset.xfBadged = key;
    if (!entry) return;
    const badge = makeBadge(entry);
    const a = anchorForBadge(group, handle);
    // Redesign post header: the verified check sits inside the name link,
    // after the name. Put the badge right after it, at the same size.
    const v = a && group.matches('[id$="-author"]') && a.querySelector(VERIFIED);
    if (v) {
      fitTo(badge, v);
      v.insertAdjacentElement('afterend', badge);
      return;
    }
    if (a && group.matches('[id$="-author"]')) fitTo(badge, null);
    if (a) {
      // The name link's first child is the flex row holding the name and the
      // verified check. Appending there keeps the badge on the same line.
      const row = a.firstElementChild && a.firstElementChild.tagName !== 'SPAN' ? a.firstElementChild : a;
      row.appendChild(badge);
      return;
    }
    const leaf = nameLeaf(group);
    if (leaf) {
      // Profile header: put the badge after the verified check when there is
      // one. Climb from the icon to the sibling that sits beside the name.
      const svg = group.querySelector('svg');
      if (svg && (leaf.compareDocumentPosition(svg) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        let target = svg;
        while (target.parentElement && !target.parentElement.contains(leaf)) target = target.parentElement;
        target.insertAdjacentElement('afterend', badge);
      } else {
        leaf.insertAdjacentElement('afterend', badge);
      }
      return;
    }
    group.appendChild(badge);
  }

  // Links to a profile that sit outside a name group: mentions in post text,
  // "X reposted", notification lines, etc.
  function placeStandalone(a) {
    if (isOurs(a) || a.closest(sel.nameGroups)) return;
    // Profile tabs ("Posts") and nav links point at /handle too; skip them.
    if (a.getAttribute('role') === 'tab' || a.closest('[role="tablist"], nav, [role="navigation"], header')) return;
    // Notification summary lines ("A and B liked your post"): a badge there
    // breaks the sentence onto two lines. Posts shown on the notifications
    // page still get badges through their name blocks, and @mentions inside
    // post text are kept.
    if (a.closest('[data-testid="notification"]')) return;
    if (location.pathname.startsWith('/notifications') && !a.closest('[data-testid="tweetText"]')) return;
    const h = handleFromHref(a.href);
    if (!h) return;
    if (a.querySelector('img') || !a.textContent.trim()) return;
    // 2026 mobile redesign: posts have a name link and an "@handle" link
    // with no wrapping name group. Badge only the name link.
    if (a.textContent.trim().startsWith('@') && nameLinkNear(a, h)) return;
    const key = norm(h);
    const entry = XF.store.get(key);
    const at = afterVerified(a);
    const next = at.nextElementSibling;
    if (next && next.classList.contains('xf-badge')) {
      if (entry && next.dataset.xfHandle === key && next.classList.contains(`xf-badge--${entry.flag}`)) return;
      next.remove();
    }
    if (!entry) return;
    const badge = makeBadge(entry);
    if (at !== a) fitTo(badge, at);
    at.insertAdjacentElement('afterend', badge);
  }

  // A display-name link for the same handle within a few levels up.
  function nameLinkNear(a, h) {
    const key = h.toLowerCase();
    let p = a.parentElement;
    for (let i = 0; i < 4 && p; i++, p = p.parentElement) {
      for (const o of p.querySelectorAll('a[href]')) {
        if (o === a || o.querySelector('img')) continue;
        const t = o.textContent.trim();
        if (t && !t.startsWith('@') && (handleFromHref(o.href) || '').toLowerCase() === key) return true;
      }
    }
    return false;
  }

  const VERIFIED = '[aria-label="Verified account"][role="button"], [aria-label="Verified account"]';

  // Size a redesign badge to sit evenly beside the verified check (whose
  // rosette is a little wider than a plain circle), or to the text size.
  function fitTo(badge, ref) {
    badge.classList.add('xf-badge--fit');
    const svg = ref && (ref.matches('svg') ? ref : ref.querySelector('svg'));
    const h = svg ? svg.getBoundingClientRect().height : 0;
    if (h) { const px = `${Math.round(h * 0.78)}px`; badge.style.width = px; badge.style.height = px; }
    // Line its centre up with the check's once both are laid out; the row
    // may align by baseline, which drops a plain circle below the check.
    if (svg) requestAnimationFrame(() => {
      if (!badge.isConnected || !svg.isConnected) return;
      const a = svg.getBoundingClientRect();
      const b = badge.getBoundingClientRect();
      const dy = Math.round((a.top + a.height / 2) - (b.top + b.height / 2));
      if (dy) badge.style.transform = `translateY(${dy}px)`;
    });
  }

  // Where the badge goes: after the verified check if one directly follows
  // the name link (redesign puts it in a sibling wrapper), else after the link.
  function afterVerified(a) {
    const parent = a.parentElement;
    if (!parent) return a;
    for (let sib = a.nextElementSibling; sib; sib = sib.nextElementSibling) {
      if (sib.classList.contains('xf-badge')) continue;
      if (sib.matches('[aria-label="Verified account"]') || sib.querySelector('[aria-label="Verified account"]')) return sib;
      break;
    }
    return a;
  }

  // Redesign profile header: the name is an <h1> with no name group or link.
  function placeProfileName() {
    if (document.querySelector(sel.profileUserName)) return;
    const h = XF.dom.profileHandleFromPath();
    const h1 = h && document.querySelector('main h1');
    if (!h1 || h1.closest('article, [role="article"]')) return;
    const key = norm(h);
    const entry = XF.store.get(key);
    const at = afterVerified(h1);
    const next = at.nextElementSibling;
    if (next && next.classList.contains('xf-badge')) {
      if (entry && next.dataset.xfHandle === key && next.classList.contains(`xf-badge--${entry.flag}`)) return;
      next.remove();
    }
    if (!entry) return;
    const badge = makeBadge(entry);
    if (at !== h1) fitTo(badge, at);
    at.insertAdjacentElement('afterend', badge);
  }

  function scan(root) {
    if (!XF.store.isEnabled()) return;
    if (!root || root.nodeType !== 1) return;
    if (isOurs(root)) return;
    try { placeProfileName(); } catch (e) { console.warn('[XF] profile name', e); }
    const groups = root.matches(sel.nameGroups) ? [root] : [];
    groups.push(...root.querySelectorAll(sel.nameGroups));
    for (const g of groups) { try { placeInGroup(g); } catch (e) { console.warn('[XF] badge group', e); } }
    const anchors = root.matches('a[href]') ? [root] : [];
    anchors.push(...root.querySelectorAll('a[href]'));
    for (const a of anchors) { try { placeStandalone(a); } catch (e) { console.warn('[XF] badge anchor', e); } }
  }

  function clearAll() {
    for (const b of document.querySelectorAll('.xf-badge')) b.remove();
    for (const g of document.querySelectorAll('[data-xf-badged]')) delete g.dataset.xfBadged;
  }

  function refreshAll() {
    clearAll();
    scan(document.body);
  }

  function installEvents() {
    const badgeOf = (e) => (e.target && e.target.closest ? e.target.closest('.xf-badge') : null);
    document.addEventListener('mouseover', (e) => {
      const b = badgeOf(e);
      if (b) XF.ui.showTooltip(b, XF.store.get(b.dataset.xfHandle));
    });
    document.addEventListener('mouseout', (e) => {
      if (badgeOf(e)) XF.ui.scheduleHideTooltip();
    });
    // Capture + stop so the tweet's own click handler does not navigate.
    document.addEventListener('click', (e) => {
      const b = badgeOf(e);
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      XF.ui.showTooltip(b, XF.store.get(b.dataset.xfHandle), true);
    }, true);
    document.addEventListener('keydown', (e) => {
      const b = badgeOf(e);
      if (b && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); e.stopPropagation();
        XF.ui.showTooltip(b, XF.store.get(b.dataset.xfHandle), true);
      }
    }, true);
  }

  XF.badges = { scan, refreshAll, clearAll, installEvents, groupHandle };
})();

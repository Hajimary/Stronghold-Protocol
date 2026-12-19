// The board, shop and direction wheel use client coordinates. Rotate their browsing context
// together so that CSS media queries, hit testing and pointer capture use the same viewport.
import { clearLaunchParam, detectFeatures, fullscreen } from './device.js';
import { pwaInstall } from '../pwa.js';

export function landscapeSize(width, height, turn) {
  const w = turn ? height : width;
  const h = turn ? width : height;
  const scale = Math.min(1, w / 640, h / 360);
  return { width: Math.ceil(w / scale), height: Math.ceil(h / scale), scale };
}

// Must run synchronously in the tap. Fulfilment of either API does not imply that the viewport changed.
export async function requestLandscape(win) {
  if (!fullscreen.active(win) && !detectFeatures(win).standalone && await fullscreen.enter(win)) return;
  try { await win.screen?.orientation?.lock?.('landscape'); } catch { /* the page can turn independently */ }
}

/** Returns true only in the outer document, before session lookup, WebSocket and audio setup. */
export function installLandscape(win = window) {
  const doc = win.document;
  const enter = doc.getElementById('rotate-enter');
  if (win.frameElement?.id === 'landscape-frame') {
    clearLaunchParam('spViewport', win);
    doc.querySelector('.rotate-hint')?.remove();
    return false;
  }
  if (!enter || win !== win.top) return false;
  const upright = () => win.innerHeight >= win.innerWidth;
  const portrait = () => upright() && win.innerWidth <= 1024 && doc.documentElement.classList.contains('sp-rotatable');
  const resume = !!win.history.state?.spRotate;
  if (resume) {
    const state = { ...win.history.state };
    delete state.spRotate;
    win.history.replaceState(state, '');
  }
  if (!portrait()) {
    // A game opened in landscape already owns the socket. If it later gets stuck upright,
    // try native rotation first. Re-enter once in this same tab so normal seat recovery applies.
    let retry;
    enter.addEventListener('click', () => {
      clearTimeout(retry);
      void requestLandscape(win);
      retry = setTimeout(() => {
        if (!portrait()) return;
        win.history.replaceState({ ...win.history.state, spRotate: true }, '');
        win.location.reload();
      }, 1200);
    });
    return false;
  }

  const host = doc.createElement('div');
  host.className = 'landscape-viewport';
  const frame = doc.createElement('iframe');
  frame.id = 'landscape-frame';
  frame.title = doc.title;
  frame.allow = 'fullscreen; screen-wake-lock';
  Object.assign(frame, { spInstall: pwaInstall });
  // Use a distinct navigation URL for browsers that suppress a frame with its parent's URL.
  const src = new URL(win.location.href);
  src.searchParams.set('spViewport', '1');
  frame.src = src.href;
  host.appendChild(frame);
  const menu = doc.getElementById('landscape-menu');
  const hint = doc.querySelector('.rotate-hint');
  let manual = resume;
  let direction = 90;
  const layout = () => {
    const turn = manual && upright();
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    const box = landscapeSize(w, h, turn);
    frame.style.width = box.width + 'px';
    frame.style.height = box.height + 'px';
    frame.style.transform = 'translate(-50%, -50%) rotate(' + (turn ? direction : 0) + 'deg) scale(' + box.scale + ')';
    doc.documentElement.classList.toggle('sp-manual-landscape', turn);
    menu.hidden = !turn;
    if (!turn) menu.open = false;
    menu.style.setProperty('--turn', direction + 'deg');
    menu.toggleAttribute('data-reverse', direction < 0);
    const blocked = !turn && portrait();
    frame.toggleAttribute('inert', blocked);
    frame.tabIndex = blocked ? -1 : 0;
    frame.setAttribute('aria-hidden', String(blocked));
    if (blocked) hint.removeAttribute('aria-hidden');
    else hint.setAttribute('aria-hidden', 'true');
  };
  enter.addEventListener('click', () => {
    manual = true;
    void requestLandscape(win);
    layout();
  });
  doc.getElementById('rotate-flip').addEventListener('click', () => {
    direction = -direction;
    menu.open = false;
    layout();
  });
  doc.getElementById('rotate-reset').addEventListener('click', () => {
    manual = false;
    direction = 90;
    try { win.screen?.orientation?.unlock?.(); } catch { /* optional */ }
    layout();
    if (portrait()) enter.focus();
  });

  // Keep the same document alive when the physical screen rotates or browser bars resize.
  doc.body.appendChild(host);
  doc.getElementById('boot')?.remove();
  win.addEventListener('resize', layout);
  win.addEventListener('orientationchange', layout);
  win.screen?.orientation?.addEventListener?.('change', layout);
  if (win.ResizeObserver) new win.ResizeObserver(layout).observe(host);
  layout();
  return true;
}

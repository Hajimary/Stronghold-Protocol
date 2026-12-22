// Only the selected handbook entry owns a preview. Reuse the battle skeleton cache and one
// transparent canvas for the lifetime of the detail pane, even when the selection changes.
import { h } from '../../vendor/preact.module.js';
import { useLayoutEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { splitHashedPath } from '../../../shared/assetPaths.js';
import { data } from '../data.js';
import { reducedMotion } from '../ui/device.js';
import { settingsStore } from '../ui/settingsStore.js';

function hasLocal(local, sl) {
  const group = local?.groups?.[sl?.group];
  return !!(group && Array.isArray(sl?.textures) && sl.textures.length && [sl.skel, sl.atlas, ...sl.textures].every(k => group[k]?.path));
}

// Never derive file paths from an id. The light manifest lookup keeps the heavy asset store off
// the lobby's initial import graph. spineEntry below validates the selected record before use.
export function resolveCodexModel(m, e, local = data.get('local')) {
  const ids = [e?.spine, e?.prefabKey, e?.sourceKey, e?.key].filter(k => typeof k === 'string' && k.startsWith('enemy_'));
  const base = ids.map(k => k.replace(/_\d+$/, '')).filter(k => !ids.includes(k));
  for (const key of [...ids, ...base]) {
    const row = m?.enemies?.[key];
    if (!row) continue;
    const installed = hasLocal(local, row.spineLocal);
    if (installed || row.spine?.skel || m.enemies[row.spineAliasOf]?.spine?.skel) {
      return { key, approximate: base.includes(key) || !!(row.spineAliasOf && !installed) };
    }
  }
  return null;
}

// A source-only server still lists plain paths for missing files. Avoid handing an incomplete
// atlas to pixi-spine. Model hashes and host imports already verify every page.
async function filesPresent(entry, signal) {
  if (entry.filesVerified || !entry.skel.startsWith('/assets/') || splitHashedPath(entry.skel).hash) return true;
  for (const path of [entry.skel, entry.atlas, ...(entry.textures || [])]) {
    if (!path.startsWith('/assets/')) return false;
    const res = await fetch(path, { method: 'HEAD', signal });
    if (res.status === 404 || res.status === 410) return false;
    if (!res.ok && res.status !== 405) throw new Error('Codex file unavailable');
  }
  return true;
}

// The portrait is square. Fit the posed mesh, including off-centre weapons and hovering bodies.
const SIZE = 256;
function pose(actor, entry, skeleton) {
  const names = new Set(skeleton.animations.map(a => a.name));
  const idle = [entry.anims?.idle, 'Idle', 'Default', 'Move_Loop', 'Relax'].find(k => names.has(k));
  if (idle) actor.state.setAnimation(0, idle, true);
  actor.update(0);
  const b = actor.getLocalBounds();
  const scale = SIZE * 0.9 / Math.max(b.width, b.height);
  if (!(b.width > 0 && b.height > 0 && Number.isFinite(scale))) throw new Error('Empty codex pose');
  actor.scale.set(scale);
  actor.position.set(SIZE / 2 - (b.x + b.width / 2) * scale, SIZE / 2 - (b.y + b.height / 2) * scale);
  return !!idle;
}

export function CodexModel({ e, m, children, onStatus }) {
  const canvas = useRef(null);
  const app = useRef(null);
  const local = data.get('local');
  const key = resolveCodexModel(m, e, local)?.key;
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    setReady(false);
    onStatus?.(key ? 'loading' : 'missing');
    if (!key) return;
    let dead = false, actor = null, held = null, cache = null;
    const controller = new AbortController();
    const release = () => {
      if (held) cache.release(held);
      held = null;
    };
    const clear = () => {
      app.current?.stop();
      actor?.destroy({ children: true, texture: false, baseTexture: false });
      actor = null;
      release();
    };
    const load = async () => {
      const { assets, spineEntry } = await import('../assets.js');
      const first = spineEntry(m, key, { local });
      if (dead) return;
      if (!first) throw new Error('Invalid codex model');
      cache = assets.spine;
      let P, skeleton;
      for (let entry = first; entry; entry = entry.fallback) {
        const timeout = setTimeout(() => controller.abort(), 10000);
        let available;
        try { available = await filesPresent(entry, controller.signal); }
        finally { clearTimeout(timeout); }
        if (dead) return;
        if (!available) continue;
        if (!P) {
          const { ensurePixi } = await import('../render/app/pixi.js');
          if (dead) return;
          P = await ensurePixi();
          if (dead) return;
        }
        held = entry;
        try { skeleton = await cache.acquire(held); break; }
        catch (error) {
          if (dead) return;
          release();
          if (!entry.fallback) throw error;
        }
      }
      if (dead) return;
      if (!skeleton) { onStatus?.('missing'); return; }
      const stage = app.current ??= new P.Application({
        view: canvas.current, width: SIZE, height: SIZE, backgroundAlpha: 0, autoStart: false,
      });
      actor = new P.spine.Spine(skeleton);
      const animate = pose(actor, held, skeleton);
      stage.stage.addChild(actor);
      stage.render();
      if (animate && settingsStore.get().themeMotion !== false && !reducedMotion()) {
        stage.ticker.maxFPS = 30;
        stage.start();
      }
      setReady(true);
      onStatus?.('ready');
    };
    // Skip transient selections while scrolling or typing. Pending loads may finish after a switch.
    const timer = setTimeout(() => load().catch(() => {
      if (dead) return;
      clear();
      onStatus?.('failed');
    }), 90);
    return () => { dead = true; clearTimeout(timer); controller.abort(); clear(); };
  }, [key, m, local, onStatus]);
  useLayoutEffect(() => () => {
    app.current?.destroy(false, { children: true, texture: false, baseTexture: false });
    app.current = null;
  }, []);
  return h('span', { class: 'sw-cd__model' + (ready ? ' is-ready' : '') },
    h('canvas', { ref: canvas, 'aria-hidden': 'true', style: ready ? null : { display: 'none' } }), ready ? null : children);
}

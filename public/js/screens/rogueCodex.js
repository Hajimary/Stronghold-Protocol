// S.W.E.E.P. only. Keep this out of the match data store and all wave/preview lookups.
import { useEffect, useMemo, useState } from '../../vendor/hooks.module.js';
import { N_ } from '../../../shared/i18n.js';
import { data } from '../data.js';

export const ROGUE_THEMES = {
  1: N_('傀影与猩红孤钻'),
  3: N_('探索者的银凇止境'),
  4: N_('萨卡兹的无终奇语'),
  5: N_('岁的界园志异'),
  6: N_('沉沦者的黑流树海'),
};

// Use the server's canonical Chinese name as the row identity. An ID can represent two
// different enemies across levels, and changing languages must not split or merge rows.
export function projectCodex(rows, lookup) {
  const all = [];
  const byNativeKey = new Map();
  for (const row of rows) {
    const { name, nativeKeys, themes, power, key } = row;
    const native = nativeKeys.length ? lookup(nativeKeys.includes(key) ? key : nativeKeys[0]) : null;
    // Preserve a native description only for the exact same enemy ID, never a namesake's mechanics.
    const notes = native?.key === key && !row.abilities
      ? { desc: native.desc, descRaw: native.descRaw, abilities: native.abilities } : {};
    const e = row.stats ? { ...row, ...notes, name: native?.name || name,
      acTypes: native?.acTypes, acType: native?.acType, imported: true } : native;
    const inSeason = nativeKeys.some((id) => !lookup(id)?.tokenOnly);
    const item = { ...e, key, codexName: name, nativeKeys, inSeason, themes, power, page: row.page };
    all.push(item);
    for (const id of nativeKeys) byNativeKey.set(id, item);
  }
  return { all, byNativeKey };
}

export function useRogueCodex(version) {
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!version) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let active = true;
    (async () => {
      try {
        const response = await fetch('/api/rogue-codex/' + encodeURIComponent(version) + '.json',
          { signal: controller.signal });
        if (!response.ok) throw new Error(String(response.status));
        const rows = await response.json();
        if (!Array.isArray(rows) || !rows.length) throw new Error('Empty codex');
        if (active) setState({ version, rows });
      } catch {
        if (active) setState({ version, failed: true });
      } finally { clearTimeout(timeout); }
    })();
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [version, attempt]);

  const current = version && state?.version === version ? state : null;
  const catalog = useMemo(() => current?.rows
    ? projectCodex(current.rows, (key) => data.lookup('enemies', key)) : null, [current, data.get('enemies')]);
  return { catalog, loading: !!version && !current, failed: current?.failed,
    retry: () => { setState(null); setAttempt((n) => n + 1); } };
}

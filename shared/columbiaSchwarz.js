// The third period promotes Schwarz's existing operator forms into the public tier-3 shop.
// Reuse the same data for the verified client files, server and translated cards.
import { composeUnitRecord, unitForm } from './standIn.js';

const CHAR = 'char_340_shwaz';
const BASE = 'chess_char_3_28_a';
const ELITE = 'chess_char_3_28_b';
const TIER = 3;
const PRECISION = 'preciShip';
const selection = { skillIndex: 1, moduleId: 'uniequip_002_shwaz' };

function record(identity, backups) {
  const form = unitForm(backups, CHAR, identity.status);
  const rec = composeUnitRecord(identity, backups.units[CHAR], form, selection);
  if (!rec?.skill || (identity.isGolden && !rec.module?.active)) return null;
  // composeUnitRecord normally fields a single potential. A shop card must retain the
  // lower potential stats and talent chains for every loadout, including no module.
  // At stage 1 the default module only adds stats, leaving both base talents intact.
  rec.talents = form.talents;
  rec.potDown = form.potDown;
  if (rec.isGolden) {
    rec.talentsBase = form.talents;
    rec.modules = form.modules.map(m => ({ ...m, isDefault: m.uniEquipId === selection.moduleId }));
    const { attr } = rec.modules.find(m => m.isDefault);
    rec.potDown = {};
    for (const [rank, changes] of Object.entries(form.potDown || {})) {
      const patch = { ...changes };
      for (const [path, value] of Object.entries(changes)) {
        if (!path.startsWith('stats.')) continue;
        const key = path.slice('stats.'.length);
        patch[path] = value + (attr[key] ?? 0);
        patch['statsBase.' + key] = value;
      }
      rec.potDown[rank] = patch;
    }
  }
  return rec;
}

export function installSchwarz(data, chess) {
  const { backups, config: { economy } } = data;
  const diy = backups?.diy;
  if (!diy?.ownedPool?.includes(CHAR) || !backups.units?.[CHAR] || !economy?.chessStatus?.[TIER]) return;
  const pair = [false, true].map(isGolden => {
    const quality = isGolden ? 'golden' : 'normal';
    return record({
      chessId: isGolden ? ELITE : BASE, baseId: BASE, goldenId: ELITE, isGolden, tier: TIER,
      identifier: isGolden ? 10006 : 10005, shopSortId: 28, isHidden: false, visible: true,
      isDiy: false, chessType: 'PRESET', bonds: [PRECISION], garrisonIds: [],
      backup: { charId: CHAR, tmplId: null, skillIndex: selection.skillIndex, uniEquipId: selection.moduleId, potRank: 0 },
      price: economy.chessPrice[TIER][quality], sellPrice: economy.chessSell[TIER][quality],
      upgradeNum: isGolden ? 0 : economy.mergeCount, upgradeChessId: isGolden ? null : ELITE,
      status: economy.chessStatus[TIER][quality],
    }, backups);
  });
  if (pair.some(rec => !rec)) return;
  for (const rec of pair) chess[rec.chessId] = rec;
  // Columbia is prepended by the roster pass. Precision indexes both forms by their shared shop id.
  const precision = data.bonds?.[PRECISION];
  if (precision) {
    const include = (ids = []) => ids.includes(BASE) ? ids : [...ids, BASE].sort();
    data.bonds = { ...data.bonds, [PRECISION]: {
      ...precision,
      members: include(precision.members), visibleMembers: include(precision.visibleMembers),
    } };
  }
  const operators = { ...diy.operators };
  delete operators[CHAR];
  data.backups = { ...backups, diy: { ...diy, operators, ownedPool: diy.ownedPool.filter(id => id !== CHAR) } };
}

export function localizeSchwarz(chess, getBackups) {
  if (chess?.[BASE]?.charId !== CHAR || chess?.[ELITE]?.charId !== CHAR) return chess;
  const backups = getBackups?.();
  if (!backups?.units?.[CHAR]) return chess;
  const out = { ...chess };
  for (const id of [BASE, ELITE]) out[id] = record(chess[id], backups) ?? chess[id];
  return out;
}

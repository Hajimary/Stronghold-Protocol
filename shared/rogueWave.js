// An explicit wave or preview can carry a handbook record for the corresponding reserved key.
// Native keys must always resolve through the room's content set.
export const ROGUE_PREFIX = 'enemy_is_';

// The stage overrides spell 空值体 with 植. Preserve each form's suffix and accept either
// spelling in searches. The original stage names still identify historical battle records.
export function rogueName(name) {
  return name.replace(/^空植体/, '空值体');
}

export function rogueRecordOf(row) {
  const record = row?.rogueRecord;
  return record && typeof row.enemyKey === 'string' && row.enemyKey.startsWith(ROGUE_PREFIX)
    && row.enemyKey === record.key && record.stats && typeof record.stats === 'object' ? record : null;
}

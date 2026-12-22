// An explicit wave or preview can carry a handbook record for the corresponding reserved key.
// Native keys must always resolve through the room's content set.
export const ROGUE_PREFIX = 'enemy_is_';

export function rogueRecordOf(row) {
  const record = row?.rogueRecord;
  return record && typeof row.enemyKey === 'string' && row.enemyKey.startsWith(ROGUE_PREFIX)
    && row.enemyKey === record.key && record.stats && typeof record.stats === 'object' ? record : null;
}

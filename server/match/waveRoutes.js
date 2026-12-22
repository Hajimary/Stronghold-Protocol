// The same group can switch between a pair and a solo template after another player leaves.
// Resolve both layouts before accepting the save, so a re-pair cannot send a unit down a boss-only path.
export function projectRows(rows, source, routes) {
  const mapped = [];
  for (const row of rows) {
    const src = source.find(r => r.routeIndex === row.routeIndex);
    const similar = r => r.fly === src.fly && r.onlyEnemy === src.onlyEnemy && r.gate === src.gate;
    const sameSide = r => similar(r) && r.side === src.side;
    const index = source.filter(sameSide).indexOf(src);
    const choices = routes.filter(sameSide);
    const lane = choices[index] ?? choices[0] ?? routes.find(similar) ?? routes.find(r => r.fly === src.fly && !r.onlyEnemy);
    if (!lane) return null;
    mapped.push({ ...row, routeIndex: lane.routeIndex });
  }
  return mapped;
}

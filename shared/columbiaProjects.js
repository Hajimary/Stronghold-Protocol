export const NASTI_LAYERS_PER_POINT = 100;
// Team-wide caps are per recipient. The investment itself belongs to its donor.
export const PROJECT_CAPS = Object.freeze({ redeploy: 6, hp: 10, atk: 10, sp: 5, def: 10, aspd: 10 });
// Per-level change, in displayed percentage points or flat stat units. Both the
// engineering UI and the simulation use this table for balance adjustments.
export const PROJECT_RATES = Object.freeze({ redeploy: -5, hp: 10, atk: 5, sp: 0.1, def: 10, aspd: 5 });
export const isProject = key => typeof key === 'string' && Object.hasOwn(PROJECT_CAPS, key);

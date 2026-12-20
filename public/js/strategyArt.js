// Both the renderer and DOM use the active manifest (including cosmetic overrides and hash segments).
// The Bellone strategy borrows the base operator avatar. Its monitor treatment belongs on the frame.
import { BELLONE, DEMETR } from '../../shared/bellone.js';

const url = (value) => typeof value === 'string' && value ? value : null;

export function bandIconUrl(m, bandId) {
  if (!bandId || typeof bandId !== 'string') return null;
  const art = m?.bands && Object.hasOwn(m.bands, bandId) && url(m.bands[bandId]);
  return art || (bandId === BELLONE ? url(m?.chars?.[DEMETR]?.avatar) : null);
}

export function bandArtClass(id) {
  return id === BELLONE || id === 'icon_bellone' ? 'band-portrait' : '';
}

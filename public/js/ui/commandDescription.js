// The admin editor may be viewing another season. Its own server-supplied card and
// the localized in-game card use the same markup, never the same implicit catalogue.
export function commandDescription(raw, bandRaw, type) {
  // {@tag} extras: match CN or EN "6 different … on field" condition blocks from the strategy card.
  const extra = raw.includes('{@tag}')
    ? (bandRaw || '').match(/(?:<@[^>]+>)?<(?:在场6名不同[^>]*|With[^>]*6[^>]*different[^>]*)>[\s\S]*/)?.[0] || ''
    : '';
  // The unlock sentence already occurs in the skill row; the full strategy text supplies it for the locked row.
  const unlock = raw.includes('{@unlock}') && type === 'NONE' ? (bandRaw || '').split('\n').at(-1) : '';
  return [raw.replaceAll('{@tag}', '').replaceAll('{@unlock}', ''), extra, unlock].filter(Boolean).join('\n');
}

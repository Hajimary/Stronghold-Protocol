// Install the supplied KG01 model in the same asset root used by the host. The archive has a legacy-encoded
// directory name. Pin the known archive before decompressing, and never use an archive path for filesystem writes.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipFiles } from '../server/plugins/zip.js';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = 'a9c89dea3f11d42a2f886f96b421d3d81e0690dfacdcbd251c65bc753a14cfe8';
const stem = 'enemy_3010_mcreep';
const defaultAssets = fileURLToPath(new URL('../public/assets/', import.meta.url));

export function importMiners(archive, assets = defaultAssets, portrait) {
  const bytes = readFileSync(archive);
  if (sha256(bytes) !== expected) throw new Error('Expected the original KG01 model pack. See docs/ASSETS.md.');
  const entries = unzipFiles(bytes);
  const dest = resolve(assets, 'spine/token', stem);
  const files = ['skel', 'atlas', 'png'].map(ext => {
    const name = stem + '.' + ext;
    const data = entries.find(entry => entry.name.split('/').pop() === name)?.data;
    if (!data?.length) throw new Error('Missing ' + name);
    return { path: join(dest, name), data };
  });
  if (portrait) {
    const data = readFileSync(portrait);
    if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP') {
      throw new Error('Expected a WebP strategy portrait');
    }
    files.push({ path: resolve(assets, 'band/band_united.webp'), data });
  }
  const pending = files.filter(({ path, data }) => {
    try {
      if (!data.equals(readFileSync(path))) throw new Error('Refusing to overwrite ' + path);
      return false;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return true;
    }
  });
  for (const { path, data } of pending) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { flag: 'wx' });
  }
  return dest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length < 3 || process.argv.length > 5) {
    console.error('Usage: node tools/import-miners.mjs <KG01.zip> [assets-directory] [strategy-portrait.webp]');
    process.exitCode = 1;
  } else {
    console.log('KG01 ready:', importMiners(process.argv[2], process.argv[3], process.argv[4]));
  }
}

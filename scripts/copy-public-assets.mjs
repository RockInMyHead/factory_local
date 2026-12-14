import { constants } from 'node:fs';
import { copyFile, link, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const publicDir = join(root, 'public');
const distDir = join(root, 'dist');

const assets = [
  'mcp-logos',
  'downloads',
  'media',
  'favicon.ico',
  'favicon.svg',
  'open-factory-logo.jpg',
  'placeholder.svg',
  'robots.txt',
];

await mkdir(distDir, { recursive: true });

async function linkOrClone(source, target) {
  await rm(target, { force: true, recursive: true });
  try {
    await link(source, target);
    return;
  } catch {}

  await copyFile(source, target, constants.COPYFILE_FICLONE);
}

async function copyAsset(source, target) {
  const sourceStat = await stat(source);
  if (!sourceStat.isDirectory()) {
    await linkOrClone(source, target);
    return;
  }

  await rm(target, { force: true, recursive: true });
  await mkdir(target, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    await copyAsset(join(source, entry.name), join(target, entry.name));
  }
}

for (const asset of assets) {
  const source = join(publicDir, asset);
  if (!existsSync(source)) continue;

  const target = join(distDir, asset);
  await copyAsset(source, target);
}

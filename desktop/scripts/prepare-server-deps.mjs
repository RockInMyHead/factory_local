import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..', '..');
const serverDir = join(root, 'server');
const desktopDir = join(__dirname, '..');
const buildRoot = join(desktopDir, '.build');
const preparedServerDir = join(buildRoot, 'server-node-modules');

const targetPlatform = process.argv[2] || process.platform;
const targetArch = process.argv[3] || process.arch;
const electronVersion = '33.4.11';

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(' ')}`);
  execFileSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...options,
  });
}

console.log('=== Подготовка server dependencies для desktop-сборки ===');
console.log(`target=${targetPlatform}-${targetArch}, electron=${electronVersion}`);

rmSync(preparedServerDir, { recursive: true, force: true });
mkdirSync(buildRoot, { recursive: true });

cpSync(serverDir, preparedServerDir, {
  recursive: true,
  filter: (source) => {
    const normalized = source.replaceAll('\\', '/');
    return !normalized.includes('/node_modules')
      && !normalized.includes('/data/')
      && !normalized.endsWith('/data')
      && !normalized.includes('/.env');
  },
});

run('npm', ['install', '--omit=dev'], { cwd: preparedServerDir });

const betterDir = join(preparedServerDir, 'node_modules', 'better-sqlite3');
const betterNodePath = join(betterDir, 'build', 'Release', 'better_sqlite3.node');

if (existsSync(betterDir)) {
  run(
    'npx',
    [
      'prebuild-install',
      '--runtime',
      'electron',
      '--target',
      electronVersion,
      '--platform',
      targetPlatform,
      '--arch',
      targetArch === 'universal' ? process.arch : targetArch,
      '--force',
    ],
    { cwd: betterDir },
  );
}

if (!existsSync(betterNodePath)) {
  throw new Error(`better-sqlite3 native binary не найден: ${betterNodePath}`);
}

console.log(`OK: prepared server at ${preparedServerDir}`);

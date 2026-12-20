import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');

const args = new Set(process.argv.slice(2));
const pack = args.has('--pack');
const targetArg = [...args].find((a) => a.startsWith('--target='))?.split('=')[1];
const targets = targetArg ? [targetArg] : ['chromium', 'firefox'];

function findEsbuildBin() {
  const candidates = [
    join(ROOT, 'node_modules', '.bin', 'esbuild'),
    join(ROOT, '..', 'hayai_manga_translator', 'worker', 'node_modules', '.bin', 'esbuild'),
  ];
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return 'esbuild';
}

const esbuildBin = findEsbuildBin();

function bundleEntry({ entry, outfile, format }) {
  execFileSync(
    esbuildBin,
    [
      entry,
      '--bundle',
      `--format=${format}`,
      '--platform=browser',
      '--target=es2022',
      `--outfile=${outfile}`,
    ],
    { stdio: 'inherit', cwd: ROOT },
  );
}

function buildTarget(target) {
  if (target !== 'chromium' && target !== 'firefox') {
    throw new Error(`Unknown target: ${target}`);
  }
  const outDir = join(DIST, target);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'popup'), { recursive: true });
  mkdirSync(join(outDir, 'options'), { recursive: true });
  mkdirSync(join(outDir, 'icons'), { recursive: true });

  // Manifest
  cpSync(join(ROOT, 'manifests', `${target}.json`), join(outDir, 'manifest.json'));

  // Static assets
  cpSync(join(ROOT, 'icons'), join(outDir, 'icons'), { recursive: true });
  cpSync(join(ROOT, 'src', 'popup', 'index.html'), join(outDir, 'popup', 'index.html'));
  cpSync(join(ROOT, 'src', 'popup', 'style.css'), join(outDir, 'popup', 'style.css'));
  cpSync(join(ROOT, 'src', 'options', 'index.html'), join(outDir, 'options', 'index.html'));

  // Bundles
  bundleEntry({
    entry: join(ROOT, 'src', 'background', 'index.ts'),
    outfile: join(outDir, 'background.js'),
    format: target === 'chromium' ? 'esm' : 'iife',
  });
  bundleEntry({
    entry: join(ROOT, 'src', 'content', 'index.ts'),
    outfile: join(outDir, 'content.js'),
    format: 'iife',
  });
  bundleEntry({
    entry: join(ROOT, 'src', 'content', 'hayai-auth-bridge.ts'),
    outfile: join(outDir, 'hayai-auth-bridge.js'),
    format: 'iife',
  });
  bundleEntry({
    entry: join(ROOT, 'src', 'popup', 'index.ts'),
    outfile: join(outDir, 'popup', 'index.js'),
    format: 'esm',
  });
  bundleEntry({
    entry: join(ROOT, 'src', 'options', 'index.ts'),
    outfile: join(outDir, 'options', 'index.js'),
    format: 'esm',
  });

  console.log(`Built ${target} extension -> ${outDir}`);

  if (pack) {
    const ext = target === 'firefox' ? 'xpi' : 'zip';
    const archivePath = join(DIST, `hayai-manga-extension-${target}.${ext}`);
    rmSync(archivePath, { force: true });
    execFileSync('zip', ['-r', '-q', archivePath, '.'], { cwd: outDir, stdio: 'inherit' });
    console.log(`Packaged ${archivePath}`);
  }
}

for (const target of targets) {
  buildTarget(target);
}

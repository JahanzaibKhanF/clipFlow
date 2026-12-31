// Builds the one-file Three.js that 3D drawings use inside the sandbox: public/vendor/three-sandbox-<version>.js
//   npm install                       (three must be installed)
//   node scripts/build-three-sandbox.mjs [folder that has node_modules/three]
// The result is committed, so the app needs neither `three` in node_modules nor a change of the Next.js settings.
// After an upgrade also change THREE_VERSION in src/utils/ai/threeSandbox.ts and remove the old file.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const from = path.resolve(process.argv[2] ?? '.');
const { version } = JSON.parse(await readFile(path.join(from, 'node_modules/three/package.json'), 'utf8'));
const out = path.resolve(`public/vendor/three-sandbox-${version}.js`);
const temp = await mkdtemp(path.join(tmpdir(), 'three-sandbox-'));
try {
  await mkdir(path.dirname(out), { recursive: true });
  const entry = path.join(temp, 'entry.js');
  await writeFile(entry, `export * from ${JSON.stringify(path.join(from, 'node_modules/three/build/three.module.js'))};`);
  execFileSync('npx', ['--yes', 'esbuild@0.27.0', entry, '--bundle', '--minify', '--format=iife', '--global-name=THREE',
    '--target=es2020', '--legal-comments=inline', `--outfile=${out}`], { stdio: 'inherit' });
} finally { await rm(temp, { recursive: true, force: true }); }
console.log(out);

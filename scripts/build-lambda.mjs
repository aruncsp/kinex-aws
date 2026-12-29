import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const outDir = path.resolve('dist-lambda');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, 'config'), { recursive: true });

await build({
  entryPoints: ['backend/server/lambda.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: path.join(outDir, 'index.cjs'),
  external: ['vite'],
  logLevel: 'info',
});

// Copy runtime config file required by store.ts
fs.copyFileSync(
  path.resolve('config', 'app.config.json'),
  path.join(outDir, 'config', 'app.config.json'),
);

console.log('Lambda bundle ready at dist-lambda/index.cjs');

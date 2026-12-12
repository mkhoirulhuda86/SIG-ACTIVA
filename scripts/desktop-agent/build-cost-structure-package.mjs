import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('./Build-CostStructurePackage.ts', import.meta.url));
const register=createRequire(import.meta.url).resolve('ts-node/register');
const result = spawnSync(process.execPath, ['-r', register, entry, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, TS_NODE_COMPILER_OPTIONS: JSON.stringify({ module: 'CommonJS', moduleResolution: 'node' }) },
  windowsHide: true,
});
process.exit(result.status ?? 1);

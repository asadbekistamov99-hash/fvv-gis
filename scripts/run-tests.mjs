import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_FILES = [
  'src/core/adminSession.test.ts',
  'src/core/appFlows.test.ts',
];

const outDir = mkdtempSync(join(tmpdir(), 'fvv-gis-tests-'));
const builtFiles = [];

try {
  for (const file of TEST_FILES) {
    const outFile = join(outDir, file.replaceAll('/', '_').replace(/\.ts$/, '.mjs'));
    await build({
      entryPoints: [file],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: outFile,
      target: 'node20',
      logLevel: 'silent',
    });
    builtFiles.push(outFile);
  }
  execFileSync(process.execPath, ['--test', ...builtFiles], { stdio: 'inherit' });
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

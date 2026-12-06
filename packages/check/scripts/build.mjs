// Builds dist/esm (ESM) and dist/cjs (CommonJS), both with types, from src/ with the TypeScript the
// repo already has. No bundler and no runtime dependencies.
import { spawnSync } from 'node:child_process'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(raiz, 'package.json'))
let tsc
try {
  tsc = require.resolve('typescript/bin/tsc')
} catch {
  console.error('build: TypeScript not found (run npm ci at the repo root)')
  process.exit(1)
}

rmSync(join(raiz, 'dist'), { recursive: true, force: true })
const correr = (args) => {
  const r = spawnSync(process.execPath, [tsc, '-p', join(raiz, 'tsconfig.json'), ...args], { stdio: 'inherit' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
correr([])
correr(['--module', 'commonjs', '--moduleResolution', 'node10', '--outDir', join(raiz, 'dist/cjs')])
// The package is "type": "module"; dist/cjs says it is CommonJS.
writeFileSync(join(raiz, 'dist/cjs/package.json'), '{\n  "type": "commonjs"\n}\n')
for (const f of ['dist/esm/index.js', 'dist/esm/index.d.ts', 'dist/cjs/index.js', 'dist/cjs/index.d.ts']) {
  if (!existsSync(join(raiz, f))) {
    console.error(`build: missing ${f}`)
    process.exit(1)
  }
}
console.log('build: dist/esm and dist/cjs ready')

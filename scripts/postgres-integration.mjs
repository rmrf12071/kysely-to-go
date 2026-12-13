import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const integrationDir = resolve(root, 'integration/postgres')
const go = process.env.GO ?? (existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go')
const gofmt = process.env.GOFMT ?? (go.includes('/') ? resolve(dirname(go), 'gofmt') : 'gofmt')

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    env: process.env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run(process.execPath, ['src/cli.mjs', 'examples/users.ts', '--out', integrationDir, '--package', 'main'])
run(process.execPath, ['src/cli.mjs', 'examples/users-filter.ts', '--out', integrationDir, '--package', 'main'])
run(gofmt, ['-w', integrationDir])
run(go, ['test', '-count=1', '-v', './...'], { cwd: integrationDir })

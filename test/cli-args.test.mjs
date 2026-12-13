import assert from 'node:assert/strict'
import test from 'node:test'
import { generatedFileNames, parseArgs } from '../src/cli.mjs'

test('CLI accepts --package and defaults to generated', () => {
  assert.deepEqual(parseArgs(['queries.ts', '--package', 'domainqueries']), {
    input: 'queries.ts',
    output: 'generated',
    packageName: 'domainqueries',
  })
  assert.deepEqual(parseArgs(['queries.ts']), {
    input: 'queries.ts',
    output: 'generated',
    packageName: 'generated',
  })
})

test('CLI accepts --package alongside --out', () => {
  assert.deepEqual(parseArgs(['queries.ts', '--out', 'out', '--package', 'store']), {
    input: 'queries.ts',
    output: 'out',
    packageName: 'store',
  })
})

test('CLI rejects query names that map to the same lowercased output filename', () => {
  assert.throws(
    () => generatedFileNames('queries.ts', [
      { query: { name: 'listUsers' } },
      { query: { name: 'listusers' } },
    ]),
    /functions 'listUsers' and 'listusers' produce colliding Go output file names/,
  )
})

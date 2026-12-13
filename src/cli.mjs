#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileFile } from './compiler.mjs'
import { pascalCase } from './ir.mjs'

const usage = 'Usage: kysely-to-go <input.ts> [--out generated] [--package generated]'

export function parseArgs(args) {
  if (!args.length || args[0] === '--help' || args[0] === '-h') return { help: true }
  const options = { input: args[0], output: 'generated', packageName: 'generated' }
  for (let index = 1; index < args.length; index++) {
    if (args[index] === '--out' && args[index + 1]) options.output = args[++index]
    else if (args[index] === '--package' && args[index + 1]) options.packageName = args[++index]
    else throw new Error(usage)
  }
  return options
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.error(usage)
    process.exitCode = 2
    return
  }
  const compiled = compileFile(options.input, { packageName: options.packageName })
  const outDir = resolve(options.output)
  await mkdir(outDir, { recursive: true })
  for (const item of compiled) {
    const fileName = `${basename(options.input).replace(/\.[^.]+$/, '')}_${pascalCase(item.query.name)}.go`.toLowerCase()
    await writeFile(join(outDir, fileName), item.code)
    console.log(`${item.query.name}: ${item.sql}`)
    console.log(`wrote ${join(outDir, fileName)}`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

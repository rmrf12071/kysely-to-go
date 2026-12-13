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

export function generatedFileNames(inputFile, compiled) {
  const names = new Map()
  return compiled.map((item) => {
    const fileName = `${basename(inputFile).replace(/\.[^.]+$/, '')}_${pascalCase(item.query.name)}.go`.toLowerCase()
    const previous = names.get(fileName)
    if (previous) {
      throw new Error(`functions '${previous}' and '${item.query.name}' produce colliding Go output file names`)
    }
    names.set(fileName, item.query.name)
    return { item, fileName }
  })
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.error(usage)
    process.exitCode = 2
    return
  }
  const compiled = compileFile(options.input, { packageName: options.packageName })
  const generated = generatedFileNames(options.input, compiled)
  const outDir = resolve(options.output)
  await mkdir(outDir, { recursive: true })
  for (const { item, fileName } of generated) {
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

export class CompileError extends Error {
  constructor(message, file, node) {
    const start = node?.getStart?.() ?? 0
    const lc = node?.getSourceFile?.().getLineAndCharacterOfPosition?.(start)
    super(`${file}${lc ? `:${lc.line + 1}:${lc.character + 1}` : ''}: ${message}`)
    this.name = 'CompileError'
  }
}

const goKeywords = new Set([
  'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'for',
  'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range', 'return', 'select',
  'struct', 'switch', 'type', 'var',
])

export function validateGoPackageName(name, file) {
  if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name === '_' || goKeywords.has(name)) {
    throw new CompileError(`invalid Go package name '${name}'`, file)
  }
  return name
}

export function pascalCase(value) {
  const words = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
  return words.map((part) => part.toLowerCase() === 'id' ? 'ID' : part[0].toUpperCase() + part.slice(1)).join('')
}

export function goType(typeName, file, node) {
  const name = typeName.replace(/\s/g, '')
  const types = new Map([
    ['string', 'string'],
    ['number', 'int64'],
    ['boolean', 'bool'],
  ])
  const result = types.get(name)
  if (!result) throw new CompileError(`unsupported TypeScript type '${typeName}'`, file, node)
  return result
}

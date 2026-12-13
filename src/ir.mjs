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
const generatedGoParameterNames = new Set(['ctx', 'db', 'rows', 'err', 'result'])

export function goIdentifier(name) {
  return name.replace(/[^a-zA-Z0-9_]/g, '_')
}

export function validateGoQueryParameterNames(parameters, file) {
  const seen = new Map()
  for (const parameter of parameters) {
    const name = goIdentifier(parameter.name)
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name === '_') {
      throw new CompileError(`query parameter '${parameter.name}' does not produce a usable Go identifier`, file, parameter.node)
    }
    if (goKeywords.has(name)) {
      throw new CompileError(`query parameter '${parameter.name}' maps to reserved Go keyword '${name}'`, file, parameter.node)
    }
    if (generatedGoParameterNames.has(name)) {
      throw new CompileError(`query parameter '${parameter.name}' conflicts with generated Go identifier '${name}'`, file, parameter.node)
    }
    const previous = seen.get(name)
    if (previous) {
      throw new CompileError(
        `query parameters '${previous.name}' and '${parameter.name}' map to the same Go identifier '${name}'`,
        file,
        parameter.node,
      )
    }
    seen.set(name, parameter)
  }
}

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

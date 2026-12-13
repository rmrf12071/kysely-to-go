import { resolve } from 'node:path'
import { API, ModuleKind, ModuleResolutionKind, ScriptTarget } from 'typescript/sync'
import { SyntaxKind as K } from 'typescript/ast'
import { CompileError, goType, validateGoPackageName } from './ir.mjs'
import { generateSQL } from './sql-generator.mjs'
import { generateGo } from './go-generator.mjs'

const operatorMap = new Map([
  ['=', '='], ['==', '='], ['!=', '!='], ['<>', '!='],
  ['>', '>'], ['>=', '>='], ['<', '<'], ['<=', '<='],
  ['like', 'like'], ['ilike', 'ilike'], ['is', 'is'], ['is not', 'is not'],
  ['in', 'in'], ['not in', 'not in'],
])

function text(node, source) {
  return node.getText(source)
}

function staticIdentifier(node, source, file, context) {
  if (node.kind !== K.StringLiteral || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(node.text)) {
    throw new CompileError(`${context} must be a static simple identifier`, file, node)
  }
  return node.text
}

function callChain(expression, source, file) {
  const calls = []
  let current = expression
  while (current.kind === K.CallExpression) {
    const access = current.expression
    if (access.kind !== K.PropertyAccessExpression) {
      throw new CompileError('query calls must use a static method chain', file, current)
    }
    calls.push({ method: text(access.name, source), args: [...current.arguments], node: current })
    current = access.expression
  }
  return { root: current, calls: calls.reverse() }
}

function literalValue(node, source) {
  if (node.kind === K.StringLiteral || node.kind === K.NoSubstitutionTemplateLiteral) {
    return { kind: 'literal', value: node.text, type: 'string', node }
  }
  if (node.kind === K.NumericLiteral) return { kind: 'literal', value: Number(node.text), type: 'number', node }
  if (node.kind === K.TrueKeyword || node.kind === K.FalseKeyword) {
    return { kind: 'literal', value: node.kind === K.TrueKeyword, type: 'boolean', node }
  }
  if (node.kind === K.NullKeyword) return { kind: 'null', value: null, type: 'null', node }
  if (node.kind === K.Identifier) return { kind: 'identifier', name: text(node, source), node }
  throw new CompileError(`unsupported value expression '${text(node, source)}'`, source.fileName, node)
}

function expressionFrom(node, source, checker, file) {
  if (node.kind === K.ArrayLiteralExpression) {
    return { kind: 'array', elements: [...node.elements].map((element) => expressionFrom(element, source, checker, file)), node }
  }
  const value = literalValue(node, source)
  if (value.kind === 'identifier') {
    value.type = checker.typeToString(checker.getTypeAtLocation(node))
    goType(value.type, file, node)
  }
  return value
}

function propertyType(checker, rowType, property, file, node) {
  const symbol = checker.getPropertyOfType(rowType, property)
  if (!symbol) throw new CompileError(`cannot resolve selected column '${property}' result type`, file, node)
  const type = checker.typeToString(checker.getTypeOfSymbol(symbol))
  goType(type, file, node)
  return type
}

function analyzeFunction(fn, source, checker, file) {
  const name = text(fn.name, source)
  const declaredParams = [...fn.parameters]
  const dbParam = declaredParams.find((param) => text(param.name, source) === 'db')
  if (!dbParam) throw new CompileError(`function '${name}' must have a 'db' parameter`, file, fn)
  const functionParameters = declaredParams
    .filter((param) => param !== dbParam)
    .map((param) => {
      if (param.name.kind !== K.Identifier) throw new CompileError('destructured parameters are not supported', file, param)
      const paramName = text(param.name, source)
      const type = checker.typeToString(checker.getTypeAtLocation(param.name))
      goType(type, file, param)
      return { name: paramName, type, node: param }
    })
  const returns = []
  fn.body?.forEachChild(function findReturns(node) {
    if (node.kind === K.ReturnStatement && node.expression) returns.push(node.expression)
    else node.forEachChild(findReturns)
  })
  if (returns.length !== 1) throw new CompileError(`function '${name}' must contain exactly one return statement`, file, fn)
  let expression = returns[0]
  if (expression.kind === K.AwaitExpression) expression = expression.expression
  const chain = callChain(expression, source, file)
  if (chain.root.kind !== K.Identifier || text(chain.root, source) !== 'db') {
    throw new CompileError("query must start from the function's 'db' parameter", file, chain.root)
  }
  const methods = chain.calls.map((call) => call.method)
  if (methods.at(-1) !== 'execute') throw new CompileError('query must end in .execute()', file, expression)

  const query = {
    name,
    node: fn,
    columns: [],
    columnTypes: [],
    table: undefined,
    predicates: [],
    predicateJoin: 'and',
    orderBy: [],
    limit: undefined,
    offset: undefined,
    functionParameters,
  }

  let fromSeen = false
  for (const call of chain.calls) {
    const args = call.args
    switch (call.method) {
      case 'selectFrom':
        if (fromSeen || args.length !== 1 || args[0].kind !== K.StringLiteral) {
          throw new CompileError('selectFrom requires one static table name', file, call.node)
        }
        query.table = staticIdentifier(args[0], source, file, 'table name')
        fromSeen = true
        break
      case 'select': {
        if (!fromSeen || args.length !== 1) throw new CompileError('select requires a static column list after selectFrom', file, call.node)
        const columns = args[0].kind === K.ArrayLiteralExpression ? [...args[0].elements] : [args[0]]
        for (const column of columns) {
          if (column.kind !== K.StringLiteral) throw new CompileError('selected columns must be string literals', file, column)
          query.columns.push(staticIdentifier(column, source, file, 'selected column'))
        }
        break
      }
      case 'where': {
        if (args.length === 2 && args[0].kind === K.StringLiteral) {
          const column = staticIdentifier(args[0], source, file, 'WHERE column')
          const value = expressionFrom(args[1], source, checker, file)
          const operator = value.kind === 'null' ? 'is' : '='
          query.predicates.push({ column, operator, value, node: call.node })
        } else if (args.length === 3 && args[0].kind === K.StringLiteral && args[1].kind === K.StringLiteral) {
          const column = staticIdentifier(args[0], source, file, 'WHERE column')
          const rawOperator = args[1].text.toLowerCase()
          const operator = operatorMap.get(rawOperator)
          if (!operator) throw new CompileError(`unsupported WHERE operator '${rawOperator}'`, file, args[1])
          const value = expressionFrom(args[2], source, checker, file)
          if ((operator === 'in' || operator === 'not in') && value.kind === 'array' && value.elements.length === 0) {
            throw new CompileError('empty IN lists are not supported', file, args[2])
          }
          query.predicates.push({ column, operator, value, node: call.node })
        } else {
          throw new CompileError('where must use where(column, operator, value) with static column/operator', file, call.node)
        }
        break
      }
      case 'orderBy': {
        if (args.length < 1 || args.length > 2 || args[0].kind !== K.StringLiteral) {
          throw new CompileError('orderBy requires a static column and optional direction', file, call.node)
        }
        const direction = args[1] ? text(args[1], source).replaceAll("'", '').replaceAll('"', '').toLowerCase() : 'asc'
        if (direction !== 'asc' && direction !== 'desc') throw new CompileError(`unsupported order direction '${direction}'`, file, call.node)
        query.orderBy.push({ column: staticIdentifier(args[0], source, file, 'ORDER BY column'), direction })
        break
      }
      case 'limit':
      case 'offset': {
        if (args.length !== 1) throw new CompileError(`${call.method} requires one value`, file, call.node)
        query[call.method] = expressionFrom(args[0], source, checker, file)
        break
      }
      case 'execute':
        break
      default:
        throw new CompileError(`unsupported query method '${call.method}'`, file, call.node)
    }
  }
  if (!query.table || !query.columns.length) throw new CompileError('query requires selectFrom() and select([...])', file, fn)
  if (!query.predicates.length) throw new CompileError('Phase 1 queries must include at least one WHERE condition', file, fn)

  const awaited = checker.getAwaitedType(checker.getTypeAtLocation(expression))
  const rowType = checker.getTypeArguments(awaited)[0]
  if (!rowType) throw new CompileError('could not infer SELECT result row type', file, expression)
  query.columnTypes = query.columns.map((column) => propertyType(checker, rowType, column, file, expression))
  return query
}

export function compileFile(inputFile, options = {}) {
  const file = resolve(inputFile)
  const packageName = validateGoPackageName(options.packageName ?? 'generated', file)
  using api = new API()
  using program = api.createProgram([file], {
    strict: true,
    skipLibCheck: true,
    target: ScriptTarget.ES2022,
    module: ModuleKind.NodeNext,
    moduleResolution: ModuleResolutionKind.NodeNext,
  })
  const diagnostics = [
    ...program.getProgramDiagnostics(),
    ...program.getSyntacticDiagnostics(file),
    ...program.getSemanticDiagnostics(file),
  ]
  if (diagnostics.length) {
    throw new Error(api.formatDiagnosticsWithColorAndContext(diagnostics))
  }
  const source = program.getSourceFile(file)
  const checker = program.getProject().checker
  const functions = []
  source.forEachChild((node) => {
    if (node.kind === K.FunctionDeclaration && node.name && node.body &&
      node.parameters.some((param) => param.name.kind === K.Identifier && text(param.name, source) === 'db')) {
      functions.push(analyzeFunction(node, source, checker, file))
    }
  })
  if (!functions.length) throw new CompileError('no exported function query found', file, source)
  return functions.map((query) => {
    const generated = generateSQL(query)
    const code = generateGo(query, generated, file, { packageName })
    return { query, ...generated, code }
  })
}

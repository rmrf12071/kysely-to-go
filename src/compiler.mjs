import { resolve } from 'node:path'
import { API, ModuleKind, ModuleResolutionKind, ScriptTarget } from 'typescript/sync'
import { SyntaxKind as K } from 'typescript/ast'
import { CompileError, goType, pascalCase, validateGoPackageName } from './ir.mjs'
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

function parsePredicate(columnNode, operatorNode, valueNode, source, checker, file) {
  const column = staticIdentifier(columnNode, source, file, 'WHERE column')
  const rawOperator = operatorNode.text.toLowerCase()
  const operator = operatorMap.get(rawOperator)
  if (!operator) throw new CompileError(`unsupported WHERE operator '${rawOperator}'`, file, operatorNode)
  const value = expressionFrom(valueNode, source, checker, file)
  if ((operator === 'in' || operator === 'not in') && value.kind === 'array' && value.elements.length === 0) {
    throw new CompileError('empty IN lists are not supported', file, valueNode)
  }
  return { kind: 'predicate', column, operator, value }
}

function parseExpressionBuilder(node, builderName, source, checker, file) {
  if (node.kind === K.ParenthesizedExpression) {
    return parseExpressionBuilder(node.expression, builderName, source, checker, file)
  }
  if (node.kind !== K.CallExpression) {
    throw new CompileError('where callback must return eb(...), eb.and([...]), or eb.or([...])', file, node)
  }
  if (node.expression.kind === K.PropertyAccessExpression &&
    node.expression.expression.kind === K.Identifier &&
    text(node.expression.expression, source) === builderName) {
    const operator = text(node.expression.name, source).toLowerCase()
    if ((operator !== 'and' && operator !== 'or') || node.arguments.length !== 1 ||
      node.arguments[0].kind !== K.ArrayLiteralExpression) {
      throw new CompileError('expression builder only supports and([...]) and or([...])', file, node)
    }
    const conditions = [...node.arguments[0].elements].map((item) =>
      parseExpressionBuilder(item, builderName, source, checker, file))
    if (!conditions.length) throw new CompileError(`${operator} requires at least one condition`, file, node)
    return { kind: 'logical', operator, conditions }
  }
  if (node.expression.kind === K.Identifier && text(node.expression, source) === builderName && node.arguments.length === 3 &&
    node.arguments[0].kind === K.StringLiteral && node.arguments[1].kind === K.StringLiteral) {
    return parsePredicate(node.arguments[0], node.arguments[1], node.arguments[2], source, checker, file)
  }
  throw new CompileError('unsupported expression-builder call', file, node)
}

function parseWhere(args, source, checker, file, node) {
  if (args.length === 1 && args[0].kind === K.ArrowFunction) {
    const arrow = args[0]
    if (arrow.parameters.length !== 1 || arrow.parameters[0].name.kind !== K.Identifier || arrow.body.kind === K.Block) {
      throw new CompileError('where callback must be an expression arrow with one identifier parameter', file, arrow)
    }
    return parseExpressionBuilder(arrow.body, text(arrow.parameters[0].name, source), source, checker, file)
  }
  if (args.length === 2 && args[0].kind === K.StringLiteral) {
    const column = staticIdentifier(args[0], source, file, 'WHERE column')
    const value = expressionFrom(args[1], source, checker, file)
    return { kind: 'predicate', column, operator: value.kind === 'null' ? 'is' : '=', value }
  }
  if (args.length === 3 && args[0].kind === K.StringLiteral && args[1].kind === K.StringLiteral) {
    return parsePredicate(args[0], args[1], args[2], source, checker, file)
  }
  throw new CompileError('where must use static column/operator arguments or an expression-builder callback', file, node)
}

function propertyType(checker, rowType, property, file, node) {
  const symbol = checker.getPropertyOfType(rowType, property)
  if (!symbol) throw new CompileError(`cannot resolve selected column '${property}' result type`, file, node)
  const type = checker.typeToString(checker.getTypeOfSymbol(symbol))
  goType(type, file, node)
  return type
}

function membersForType(typeNode, checker, project) {
  if (typeNode.kind === K.TypeLiteral) return [...typeNode.members]
  if (typeNode.kind !== K.TypeReference) return undefined
  const symbol = checker.getTypeAtLocation(typeNode).getSymbol()
  for (const handle of symbol?.declarations ?? []) {
    const declaration = handle.resolve(project)
    if (declaration?.kind === K.InterfaceDeclaration) return [...declaration.members]
    if (declaration?.kind === K.TypeAliasDeclaration && declaration.type.kind === K.TypeLiteral) {
      return [...declaration.type.members]
    }
  }
  return undefined
}

function selectAllColumnNames(dbParam, tableName, checker, project, source, file) {
  const dbType = checker.getTypeAtLocation(dbParam.name)
  const databaseType = checker.getTypeArguments(dbType)[0]
  const tableSymbol = databaseType && checker.getPropertyOfType(databaseType, tableName)
  for (const handle of tableSymbol?.declarations ?? []) {
    const declaration = handle.resolve(project)
    const members = declaration?.type && membersForType(declaration.type, checker, project)
    if (!members) continue
    return members.map((member) => {
      if (member.name?.kind !== K.Identifier) {
        throw new CompileError('selectAll only supports simple declared column names', file, member)
      }
      return text(member.name, source)
    })
  }
  throw new CompileError(`cannot determine declared column order for table '${tableName}'`, file, dbParam)
}

function analyzeFunction(fn, source, checker, project, file) {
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
    selectAll: false,
    resultColumns: [],
    table: undefined,
    conditions: [],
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
        if (query.selectAll) throw new CompileError('select cannot be combined with selectAll in Phase 1', file, call.node)
        if (!fromSeen || args.length !== 1) throw new CompileError('select requires a static column list after selectFrom', file, call.node)
        const columns = args[0].kind === K.ArrayLiteralExpression ? [...args[0].elements] : [args[0]]
        for (const column of columns) {
          if (column.kind !== K.StringLiteral) throw new CompileError('selected columns must be string literals', file, column)
          const selected = column.text.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?$/i)
          if (!selected) throw new CompileError('selected column must be a simple identifier optionally followed by "as alias"', file, column)
          query.columns.push({ name: selected[1], alias: selected[2] })
        }
        break
      }
      case 'selectAll':
        if (!fromSeen || args.length !== 0 || query.columns.length || query.selectAll) {
          throw new CompileError('selectAll() must be used once after selectFrom() and cannot be combined with select()', file, call.node)
        }
        query.selectAll = true
        break
      case 'where': {
        query.conditions.push(parseWhere(args, source, checker, file, call.node))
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
  if (!query.table || (!query.columns.length && !query.selectAll)) throw new CompileError('query requires selectFrom() and select([...]) or selectAll()', file, fn)
  if (!query.conditions.length) throw new CompileError('Phase 1 queries must include at least one WHERE condition', file, fn)

  const awaited = checker.getAwaitedType(checker.getTypeAtLocation(expression))
  const rowType = checker.getTypeArguments(awaited)[0]
  if (!rowType) throw new CompileError('could not infer SELECT result row type', file, expression)
  if (query.selectAll) {
    const schemaColumns = selectAllColumnNames(dbParam, query.table, checker, project, source, file)
    const resultProperties = checker.getPropertiesOfType(rowType)
    const resultNames = new Set(resultProperties.map((symbol) => symbol.name))
    if (schemaColumns.length !== resultNames.size || schemaColumns.some((column) => !resultNames.has(column))) {
      throw new CompileError(`cannot determine the complete declared column order for table '${query.table}'`, file, expression)
    }
    query.resultColumns = schemaColumns.map((name) => {
      const symbol = checker.getPropertyOfType(rowType, name)
      if (!symbol) throw new CompileError(`cannot resolve selectAll result column '${name}'`, file, expression)
      const type = checker.typeToString(checker.getTypeOfSymbol(symbol))
      goType(type, file, expression)
      return { name, type }
    })
  } else {
    query.resultColumns = query.columns.map((column) => {
      const name = column.alias ?? column.name
      return { name, type: propertyType(checker, rowType, name, file, expression) }
    })
  }
  const fieldNames = query.resultColumns.map((column) => pascalCase(column.name))
  if (new Set(fieldNames).size !== fieldNames.length) {
    throw new CompileError('selected columns produce duplicate Go struct field names', file, expression)
  }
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
  const project = program.getProject()
  const functions = []
  source.forEachChild((node) => {
    if (node.kind === K.FunctionDeclaration && node.name && node.body &&
      node.parameters.some((param) => param.name.kind === K.Identifier && text(param.name, source) === 'db')) {
      functions.push(analyzeFunction(node, source, checker, project, file))
    }
  })
  if (!functions.length) throw new CompileError('no exported function query found', file, source)
  return functions.map((query) => {
    const generated = generateSQL(query)
    const code = generateGo(query, generated, file, { packageName })
    return { query, ...generated, code }
  })
}

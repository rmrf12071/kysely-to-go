import { resolve } from 'node:path'
import { API } from 'typescript/sync'
import { SyntaxKind } from 'typescript/ast'

const file = resolve('poc/query.mts')
using api = new API()
using program = api.createProgram([file], { strict: true })

const diagnostics = [
  ...program.getSyntacticDiagnostics(),
  ...program.getSemanticDiagnostics(),
]
if (diagnostics.length) {
  console.error(api.formatDiagnosticsWithColorAndContext(diagnostics))
  process.exitCode = 1
} else {
  const source = program.getSourceFile(file)
  let queryChain = false
  const visit = (node) => {
    if (node.kind === SyntaxKind.CallExpression) {
      const text = node.getText(source)
      if (text.includes('selectFrom') && text.includes('where')) queryChain = true
    }
    node.forEachChild(visit)
  }
  visit(source)

  const selected = source.statements.find((statement) =>
    statement.kind === SyntaxKind.VariableStatement && statement.getText(source).includes('const users ='),
  )
  const nameNode = selected.declarationList.declarations[0].name
  const checker = program.getProject().checker
  const resultType = checker.typeToString(checker.getTypeAtLocation(nameNode))
  if (!queryChain || !resultType.includes('{ id: number; name: string; }')) {
    throw new Error(`Unexpected AST/type result: chain=${queryChain}, type=${resultType}`)
  }
  console.log(JSON.stringify({ queryChain, resultType }, null, 2))
}

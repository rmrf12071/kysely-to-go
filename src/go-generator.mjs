import { goIdentifier, goType, pascalCase, validateGoPackageName } from './ir.mjs'

function goValue(expression) {
  if (expression.kind === 'identifier') return goIdentifier(expression.name)
  if (expression.kind === 'property') return `${goIdentifier(expression.object)}.${expression.field}`
  if (expression.kind === 'null') return 'nil'
  if (expression.type === 'string') return JSON.stringify(expression.value)
  if (expression.type === 'boolean') return expression.value ? 'true' : 'false'
  return String(expression.value)
}

export function generateGo(query, generated, file, options = {}) {
  const packageName = validateGoPackageName(options.packageName ?? 'generated', file)
  const resultName = `${pascalCase(query.name)}Row`
  const argumentStructs = query.functionParameters
    .filter((parameter) => parameter.structName)
    .map((parameter) => ({
      name: parameter.structName,
      fields: parameter.fields.map((field) => ({ name: field.goName, type: goType(field.type, file, field.node) })),
    }))
  const fields = query.resultColumns.map((column) => {
    const type = goType(column.type, file, query.node)
    return { name: pascalCase(column.name), type }
  })
  const args = query.functionParameters.map((parameter) =>
    `${goIdentifier(parameter.name)} ${parameter.structName ?? goType(parameter.type, file, parameter.node)}`)
  const argsText = ['ctx context.Context', 'db *sql.DB', ...args].join(', ')
  const scanArgs = fields.map((field) => `&row.${field.name}`).join(', ')
  const params = generated.parameters.map(goValue)
  const argumentTypeDeclarations = argumentStructs.map((struct) => `type ${struct.name} struct {
${struct.fields.map((field) => `\t${field.name} ${field.type}`).join('\n')}
}`).join('\n\n')
  const body = `package ${packageName}

import (
	"context"
	"database/sql"
)

${argumentTypeDeclarations ? `${argumentTypeDeclarations}\n\n` : ''}type ${resultName} struct {
${fields.map((field) => `	${field.name} ${field.type}`).join('\n')}
}

func ${pascalCase(query.name)}(${argsText}) ([]${resultName}, error) {
	rows, err := db.QueryContext(ctx, ${JSON.stringify(generated.sql)}${params.length ? `, ${params.join(', ')}` : ''})
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var result []${resultName}
	for rows.Next() {
		var row ${resultName}
		if err := rows.Scan(${scanArgs}); err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return result, nil
}
`
  return body
}

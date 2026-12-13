import { goType, pascalCase, validateGoPackageName } from './ir.mjs'

const goName = (name) => name.replace(/[^a-zA-Z0-9_]/g, '_')

function goValue(expression) {
  if (expression.kind === 'identifier') return goName(expression.name)
  if (expression.kind === 'null') return 'nil'
  if (expression.type === 'string') return JSON.stringify(expression.value)
  if (expression.type === 'boolean') return expression.value ? 'true' : 'false'
  return String(expression.value)
}

export function generateGo(query, generated, file, options = {}) {
  const packageName = validateGoPackageName(options.packageName ?? 'generated', file)
  const resultName = `${pascalCase(query.name)}Row`
  const fields = query.columns.map((column, index) => {
    const type = goType(query.columnTypes[index], file, query.node)
    return { name: pascalCase(column), type }
  })
  const args = query.functionParameters.map((parameter) => `${goName(parameter.name)} ${goType(parameter.type, file, parameter.node)}`)
  const argsText = ['ctx context.Context', 'db *sql.DB', ...args].join(', ')
  const scanArgs = fields.map((field) => `&row.${field.name}`).join(', ')
  const params = generated.parameters.map(goValue)
  const body = `package ${packageName}

import (
	"context"
	"database/sql"
)

type ${resultName} struct {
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

export function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`
}

export function generateSQL(query) {
  const parameters = []
  const bind = (expression) => {
    parameters.push(expression)
    return `$${parameters.length}`
  }
  const projections = query.selectAll
    ? '*'
    : query.columns.map((column) => `${quoteIdentifier(column.name)}${column.alias ? ` as ${quoteIdentifier(column.alias)}` : ''}`).join(', ')
  const clauses = [`select ${projections}`, `from ${quoteIdentifier(query.table)}`]
  const renderCondition = (condition) => {
    if (condition.kind === 'logical') {
      return `(${condition.conditions.map(renderCondition).join(` ${condition.operator} `)})`
    }
    const predicate = condition
      const left = quoteIdentifier(predicate.column)
      const operator = predicate.operator.toLowerCase()
      if (operator === 'in' || operator === 'not in') {
        const values = predicate.value.elements
        if (!values?.length) throw new Error(`${operator} requires a non-empty literal array`)
        return `${left} ${operator} (${values.map(bind).join(', ')})`
      }
      if ((operator === 'is' || operator === 'is not') && predicate.value.kind === 'null') {
        return `${left} ${operator} null`
      }
      return `${left} ${operator} ${bind(predicate.value)}`
  }
  if (query.conditions.length) {
    clauses.push(`where ${query.conditions.map(renderCondition).join(' and ')}`)
  }
  if (query.orderBy.length) {
    clauses.push(`order by ${query.orderBy.map((item) => `${quoteIdentifier(item.column)} ${item.direction}`).join(', ')}`)
  }
  if (query.limit) clauses.push(`limit ${bind(query.limit)}`)
  if (query.offset) clauses.push(`offset ${bind(query.offset)}`)
  return { sql: clauses.join(' '), parameters }
}

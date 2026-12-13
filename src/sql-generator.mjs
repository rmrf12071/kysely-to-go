export function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`
}

export function generateSQL(query) {
  const parameters = []
  const bind = (expression) => {
    parameters.push(expression)
    return `$${parameters.length}`
  }
  const projections = query.columns.map((column) => quoteIdentifier(column)).join(', ')
  const clauses = [`select ${projections}`, `from ${quoteIdentifier(query.table)}`]
  if (query.predicates.length) {
    clauses.push(`where ${query.predicates.map((predicate) => {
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
    }).join(` ${query.predicateJoin} `)}`)
  }
  if (query.orderBy.length) {
    clauses.push(`order by ${query.orderBy.map((item) => `${quoteIdentifier(item.column)} ${item.direction}`).join(', ')}`)
  }
  if (query.limit) clauses.push(`limit ${bind(query.limit)}`)
  if (query.offset) clauses.push(`offset ${bind(query.offset)}`)
  return { sql: clauses.join(' '), parameters }
}

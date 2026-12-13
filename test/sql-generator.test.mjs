import assert from 'node:assert/strict'
import test from 'node:test'
import { generateSQL, quoteIdentifier } from '../src/sql-generator.mjs'

test('quotes identifiers and emits PostgreSQL bind parameters in SQL order', () => {
  assert.equal(quoteIdentifier('user"data'), '"user""data"')
  const query = {
    table: 'users',
    columns: [{ name: 'id' }, { name: 'name' }],
    selectAll: false,
    conditions: [
      { kind: 'predicate', column: 'age', operator: '>', value: { kind: 'identifier', name: 'minAge' } },
      { kind: 'predicate', column: 'name', operator: '=', value: { kind: 'identifier', name: 'name' } },
    ],
    orderBy: [{ column: 'id', direction: 'desc' }],
    limit: { kind: 'identifier', name: 'count' },
    offset: { kind: 'literal', value: 5 },
  }
  const result = generateSQL(query)
  assert.equal(
    result.sql,
    'select "id", "name" from "users" where "age" > $1 and "name" = $2 order by "id" desc limit $3 offset $4',
  )
  assert.deepEqual(result.parameters.map((parameter) => parameter.name ?? parameter.value), ['minAge', 'name', 'count', 5])
})

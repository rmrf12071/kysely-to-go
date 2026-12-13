import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely'
import { compileFile } from '../src/compiler.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const newDB = () => new Kysely({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (database) => new PostgresIntrospector(database),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
})

test('compiles a typed Kysely SELECT chain to PostgreSQL SQL and Go', () => {
  const [compiled] = compileFile(resolve(root, 'examples/users.ts'))
  const db = newDB()
  const oracle = db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('age', '>', 18)
    .orderBy('id', 'asc')
    .limit(25)
    .offset(0)
    .compile()
  assert.equal(
    compiled.sql,
    oracle.sql,
  )
  assert.deepEqual(oracle.parameters, [18, 25, 0])
  assert.deepEqual(compiled.parameters.map((parameter) => parameter.name), ['minAge', 'pageSize', 'pageOffset'])
  assert.match(compiled.code, /^package generated\n/)
  assert.match(compiled.code, /db\.QueryContext\(ctx/)
  assert.match(compiled.code, /rows\.Scan\(&row\.ID, &row\.Name\)/)
})

test('accepts a custom Go package name and rejects invalid names', () => {
  const [compiled] = compileFile(resolve(root, 'examples/users.ts'), { packageName: 'queries' })
  assert.match(compiled.code, /^package queries\n/)
  assert.throws(
    () => compileFile(resolve(root, 'examples/users.ts'), { packageName: 'func' }),
    /invalid Go package name 'func'/,
  )
})

test('rejects dynamic value expressions with a source location', () => {
  assert.throws(
    () => compileFile(resolve(root, 'examples/unsupported-expression.ts')),
    /unsupported-expression\.ts:\d+:\d+: unsupported value expression 'minAge \+ 1'/s,
  )
})

test('combines consecutive where calls with AND and preserves bind order', () => {
  const [compiled] = compileFile(resolve(root, 'examples/where-and.ts'))
  const db = newDB()
  const oracle = db
    .selectFrom('users')
    .select(['name'])
    .where('age', '>=', 18)
    .where('active', '=', true)
    .compile()
  assert.equal(
    compiled.sql,
    oracle.sql,
  )
  assert.deepEqual(oracle.parameters, [18, true])
  assert.deepEqual(compiled.parameters.map((parameter) => parameter.name), ['minAge', 'active'])
})

test('supports expression-builder OR with grouping and ordered parameters', () => {
  const [compiled] = compileFile(resolve(root, 'examples/where-or.ts'))
  const oracle = newDB()
    .selectFrom('users')
    .select(['id', 'name'])
    .where((eb) => eb.or([
      eb('age', '<', 18),
      eb('name', '=', 'Ada'),
    ]))
    .compile()
  assert.equal(compiled.sql, oracle.sql)
  assert.deepEqual(oracle.parameters, [18, 'Ada'])
  assert.deepEqual(compiled.parameters.map((parameter) => parameter.name), ['maxAge', 'name'])
})

test('combines a WHERE condition with a grouped OR condition', () => {
  const [compiled] = compileFile(resolve(root, 'examples/where-and-or.ts'))
  const oracle = newDB()
    .selectFrom('users')
    .select(['id', 'name'])
    .where('active', '=', true)
    .where((eb) => eb.or([
      eb('age', '>=', 18),
      eb('name', '=', 'Ada'),
    ]))
    .compile()
  assert.equal(compiled.sql, oracle.sql)
  assert.deepEqual(compiled.parameters.map((parameter) => parameter.name), ['isActive', 'minAge', 'name'])
  assert.deepEqual(oracle.parameters, [true, 18, 'Ada'])
})

test('supports selectAll and derives all result fields from the checker', () => {
  const [compiled] = compileFile(resolve(root, 'examples/select-all.ts'))
  const oracle = newDB()
    .selectFrom('users')
    .selectAll()
    .where('age', '>', 18)
    .compile()
  assert.equal(compiled.sql, oracle.sql)
  assert.deepEqual(oracle.parameters, [18])
  assert.match(compiled.code, /&row\.ID, &row\.Name, &row\.Age/)
})

test('supports selected-column aliases in SQL and generated Go fields', () => {
  const [compiled] = compileFile(resolve(root, 'examples/select-alias.ts'))
  const oracle = newDB()
    .selectFrom('users')
    .select(['id as userId', 'name as displayName'])
    .where('age', '>', 18)
    .compile()
  assert.equal(compiled.sql, oracle.sql)
  assert.deepEqual(oracle.parameters, [18])
  assert.match(compiled.code, /UserID\s+int64/)
  assert.match(compiled.code, /DisplayName\s+string/)
})

test('supports IN and NOT IN literal lists with ordered PostgreSQL bindings', () => {
  const [compiled] = compileFile(resolve(root, 'examples/where-in.ts'))
  const oracle = newDB()
    .selectFrom('users')
    .select(['age', 'name'])
    .where('age', 'in', [18, 21])
    .where('name', 'not in', ['nobody', 'root'])
    .compile()
  assert.equal(compiled.sql, oracle.sql)
  assert.deepEqual(oracle.parameters, [18, 21, 'nobody', 'root'])
  assert.deepEqual(compiled.parameters.map((parameter) => parameter.value), [18, 21, 'nobody', 'root'])
})

test('rejects empty IN lists with a source location', () => {
  assert.throws(
    () => compileFile(resolve(root, 'examples/where-in-empty.ts')),
    /where-in-empty\.ts:\d+:\d+: empty IN lists are not supported/s,
  )
})

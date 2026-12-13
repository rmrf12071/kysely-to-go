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

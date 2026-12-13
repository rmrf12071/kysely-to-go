import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely'
import { compileFile } from '../src/compiler.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function compileSource(query, parameters = 'minAge: number', extraColumns = '', prelude = '', functionName = 'unsupported') {
  const directory = mkdtempSync(join(root, 'test', '.unsupported-'))
  const file = join(directory, 'query.ts')
  const source = `import type { Kysely } from 'kysely'
interface Database {
  users: { id: number; name: string; age: number; active: boolean; createdAt: Date; ${extraColumns} }
}
${prelude}
export async function ${functionName}(db: Kysely<Database>${parameters ? `, ${parameters}` : ''}) {
  return ${query}
}
`
  writeFileSync(file, source)
  try {
    return compileFile(file)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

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

test('compiles SELECT without WHERE and emits a parameter-free QueryContext call', () => {
  const [compiled] = compileFile(resolve(root, 'examples/users-unfiltered.ts'))
  const oracle = newDB()
    .selectFrom('users')
    .select(['id', 'name'])
    .orderBy('id', 'asc')
    .compile()

  assert.equal(compiled.sql, oracle.sql)
  assert.equal(compiled.sql, 'select "id", "name" from "users" order by "id" asc')
  assert.deepEqual(oracle.parameters, [])
  assert.deepEqual(compiled.parameters, [])
  assert.doesNotMatch(compiled.sql, /\bwhere\b/i)
  assert.match(compiled.code, /func ListUsers\(ctx context\.Context, db \*sql\.DB\)/)
  assert.match(compiled.code, /QueryContext\(ctx, "select \\\"id\\\", \\\"name\\\" from \\\"users\\\" order by \\\"id\\\" asc"\)/)
})

test('supports query parameter property references and generates a function-scoped Go struct', () => {
  const [compiled] = compileFile(resolve(root, 'examples/users-filter.ts'))
  const params = { minAge: 18, pageSize: 25, pageOffset: 0 }
  const oracle = newDB()
    .selectFrom('users')
    .select(['id', 'name'])
    .where('age', '>', params.minAge)
    .orderBy('id', 'asc')
    .limit(params.pageSize)
    .offset(params.pageOffset)
    .compile()

  assert.equal(compiled.sql, oracle.sql)
  assert.deepEqual(oracle.parameters, [18, 25, 0])
  assert.deepEqual(compiled.parameters.map((parameter) => parameter.name), [
    'params.minAge', 'params.pageSize', 'params.pageOffset',
  ])
  assert.match(compiled.code, /type FindUsersByFilterParams struct \{\n\s+MinAge int64\n\s+PageSize int64\n\s+PageOffset int64\n\}/)
  assert.match(compiled.code, /func FindUsersByFilter\(ctx context\.Context, db \*sql\.DB, params FindUsersByFilterParams\)/)
  assert.match(compiled.code, /params\.MinAge, params\.PageSize, params\.PageOffset/)
})

test('supports object parameter properties inside expression-builder conditions', () => {
  const query = "db.selectFrom('users').select(['id']).where(eb => eb.or([eb('age', '>', filters.minAge), eb('age', '<', filters.maxAge)])).execute()"
  const [compiled] = compileSource(query, 'filters: { minAge: number; maxAge: number }')
  const filters = { minAge: 18, maxAge: 65 }
  const oracle = newDB()
    .selectFrom('users')
    .select(['id'])
    .where((eb) => eb.or([
      eb('age', '>', filters.minAge),
      eb('age', '<', filters.maxAge),
    ]))
    .compile()

  assert.equal(compiled.sql, oracle.sql)
  assert.deepEqual(compiled.parameters.map((parameter) => parameter.name), ['filters.minAge', 'filters.maxAge'])
  assert.match(compiled.code, /type UnsupportedFilters struct/)
  assert.match(compiled.code, /filters\.MinAge, filters\.MaxAge/)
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

test('rejects unsupported value expression forms', async (t) => {
  const cases = [
    {
      name: 'function calls',
      query: "db.selectFrom('users').select(['id']).where('age', '>', Math.max(minAge, 1)).execute()",
      error: /unsupported value expression 'Math\.max\(minAge, 1\)'/,
    },
    {
      name: 'property access on a local value instead of a query parameter',
      prelude: 'const filters = { minAge: 18 }',
      query: "db.selectFrom('users').select(['id']).where('age', '>', filters.minAge).execute()",
      error: /property reference 'filters\.minAge' must refer to a supported query parameter/,
    },
  ]

  for (const item of cases) {
    await t.test(item.name, () => {
      assert.throws(
        () => compileSource(item.query, item.parameters, '', item.prelude),
        item.error,
      )
    })
  }
})

test('rejects scalar values that are not query function parameters', () => {
  assert.throws(
    () => compileSource(
      "db.selectFrom('users').select(['id']).where('age', '>', minAge).execute()",
      '',
      '',
      'const minAge: number = 18',
    ),
    /value identifier 'minAge' must refer to a scalar query parameter/,
  )
})

test('rejects optional and nested object parameter properties without Go mappings', async (t) => {
  const cases = [
    {
      name: 'optional property',
      parameters: 'filters: { minAge: number; active?: boolean }',
      query: "db.selectFrom('users').select(['id']).where('age', '>', filters.minAge).execute()",
      error: /unsupported TypeScript type/,
    },
    {
      name: 'nested property',
      parameters: 'filters: { range: { minAge: number } }',
      query: "db.selectFrom('users').select(['id']).where('age', '>', filters.range.minAge).execute()",
      error: /unsupported TypeScript type/,
    },
  ]
  for (const item of cases) {
    await t.test(item.name, () => {
      assert.throws(
        () => compileSource(item.query, item.parameters),
        item.error,
      )
    })
  }
})

test('rejects IN and NOT IN array variables', () => {
  assert.throws(
    () => compileSource("db.selectFrom('users').select(['id']).where('age', 'in', ages).execute()", 'minAge: number', '', 'const ages: number[] = [18, 21]'),
    /IN and NOT IN values must be literal arrays/,
  )
})

test('rejects block WHERE callbacks', () => {
  assert.throws(
    () => compileSource("db.selectFrom('users').select(['id']).where(eb => { return eb('age', '>', minAge) }).execute()"),
    /where callback must be an expression arrow with one identifier parameter/,
  )
})

test('rejects dynamically assembled query chains', () => {
  const query = `(() => {
    let query = db.selectFrom('users').select(['id']).where('age', '>', minAge)
    if (includeActive) query = query.where('active', '=', true)
    return query.execute()
  })()`
  assert.throws(
    () => compileSource(query, 'minAge: number, includeActive: boolean'),
    /query calls must use a static method chain/,
  )
})

test('rejects Go keywords and generated-name collisions in query parameters', async (t) => {
  const cases = [
    {
      name: 'Go keyword',
      parameters: 'map: number',
      value: 'map',
      error: /query parameter 'map' maps to reserved Go keyword 'map'/,
    },
    {
      name: 'context argument',
      parameters: 'ctx: number',
      value: 'ctx',
      error: /query parameter 'ctx' conflicts with generated Go identifier 'ctx'/,
    },
    {
      name: 'rows local',
      parameters: 'rows: number',
      value: 'rows',
      error: /query parameter 'rows' conflicts with generated Go identifier 'rows'/,
    },
    {
      name: 'error local',
      parameters: 'err: number',
      value: 'err',
      error: /query parameter 'err' conflicts with generated Go identifier 'err'/,
    },
    {
      name: 'result local',
      parameters: 'result: number',
      value: 'result',
      error: /query parameter 'result' conflicts with generated Go identifier 'result'/,
    },
    {
      name: 'blank identifier',
      parameters: '_: number',
      value: '_',
      error: /query parameter '_' does not produce a usable Go identifier/,
    },
  ]
  for (const item of cases) {
    await t.test(item.name, () => {
      assert.throws(
        () => compileSource(`db.selectFrom('users').select(['id']).where('age', '>', ${item.value}).execute()`, item.parameters),
        item.error,
      )
    })
  }
})

test('rejects query arguments and declarations that collide after Go name generation', async (t) => {
  await t.test('argument normalization', () => {
    assert.throws(
      () => compileSource(
        "db.selectFrom('users').select(['id']).where('age', '>', _minAge).execute()",
        '_minAge: number, $minAge: number',
      ),
      /map to the same Go identifier '_minAge'/,
    )
  })

  await t.test('parameter struct and result struct', () => {
    assert.throws(
      () => compileSource(
        "db.selectFrom('users').select(['id']).where('age', '>', row.minAge).execute()",
        'row: { minAge: number }',
      ),
      /generated Go identifier 'UnsupportedRow' is shared by result type for 'unsupported' and parameter type for 'unsupported'/,
    )
  })

  await t.test('result type and another function declaration', () => {
    const sibling = `export async function listUsers(db: Kysely<Database>) {
      return db.selectFrom('users').select(['id']).execute()
    }`
    assert.throws(
      () => compileSource(
        "db.selectFrom('users').select(['id']).execute()",
        '',
        '',
        sibling,
        'listUsersRow',
      ),
      /generated Go identifier 'ListUsersRow' is shared by result type for 'listUsers' and function 'listUsersRow'/,
    )
  })

})

test('rejects selected columns that do not produce Go struct field names', () => {
  assert.throws(
    () => compileSource(
      "db.selectFrom('users').select(['_']).where('age', '>', minAge).execute()",
      'minAge: number',
      '_: number',
    ),
    /selected columns do not produce valid Go struct field names/,
  )
})

test('rejects result types without a Phase 1 Go mapping', () => {
  assert.throws(
    () => compileSource("db.selectFrom('users').select(['createdAt']).where('age', '>', minAge).execute()"),
    /unsupported TypeScript type 'Date'/,
  )
})

test('rejects JOIN methods outside the Phase 1 query subset', () => {
  assert.throws(
    () => compileSource("db.selectFrom('users').innerJoin('users as other', 'other.id', 'users.id').select(['users.id']).where('users.age', '>', minAge).execute()"),
    /unsupported query method 'innerJoin'/,
  )
})

test('rejects unsupported selectAll forms', async (t) => {
  const cases = [
    {
      name: 'arguments',
      query: "db.selectFrom('users').selectAll('users').where('age', '>', minAge).execute()",
      error: /selectAll\(\) must be used once after selectFrom\(\) and cannot be combined with select\(\)/,
    },
    {
      name: 'combining selectAll and select',
      query: "db.selectFrom('users').selectAll().select(['name']).where('age', '>', minAge).execute()",
      error: /select cannot be combined with selectAll in Phase 1/,
    },
  ]
  for (const item of cases) {
    await t.test(item.name, () => {
      assert.throws(
        () => compileSource(item.query),
        item.error,
      )
    })
  }
})

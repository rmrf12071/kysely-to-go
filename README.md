# kysely-to-go

`kysely-to-go` compiles TypeScript functions with a `db` parameter and a supported Kysely query into Go functions that run the query with `database/sql`. Each eligible function in an input file is generated as a Go function.

TypeScript, its compiler API, and Kysely are used during analysis and code generation. Generated Go code does not require a JavaScript or Node.js runtime.

## Status

The current implementation covers basic PostgreSQL `SELECT` queries. It performs TypeScript diagnostics and reads inferred Kysely result types, generates SQL and Go separately, and reports unsupported query shapes with source locations where possible.

SQL generation is compared with Kysely's `.compile()` output. The optional PostgreSQL integration test generates the Go query, connects through `database/sql`, creates a temporary fixture table, and checks returned rows against a real server.

## Requirements

- Node.js 24
- Go 1.27 for formatting and building generated Go
- TypeScript 7.1 RC and Kysely 0.29.9 (installed from the lockfile)

Install the JavaScript dependencies and run the tests:

```sh
npm ci
npm test
```

## Generate Go

Generate the included example into `generated/`:

```sh
npm run build
```

For another TypeScript input, provide an output directory and, optionally, a Go package name:

```sh
node src/cli.mjs ./src/queries.ts --out ./internal/queries --package queries
```

`--out` defaults to `generated`. `--package` defaults to `generated`. The package name must be a valid non-keyword Go identifier.

Place the generated `.go` files inside your Go module, then format and build them:

```sh
gofmt -w ./internal/queries/*.go
go build ./...
```

The generated functions accept `context.Context`, `*sql.DB`, and the TypeScript query function's parameters. Scalar parameters remain individual Go arguments. Object parameters become function-scoped Go structs; for example, the `params` argument of `findUsers` becomes `FindUsersParams`. The application supplies and opens its own PostgreSQL driver and `*sql.DB`.

## TypeScript input

The compiler currently recognizes named function declarations that take a parameter named `db` and contain one return statement with a static Kysely method chain ending in `.execute()`.

```typescript
import type { Kysely } from 'kysely'

interface Database {
  users: {
    id: number
    name: string
    age: number
  }
}

export async function findUsers(
  db: Kysely<Database>,
  minAge: number,
  pageSize: number,
  pageOffset: number,
) {
  return db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('age', '>', minAge)
    .orderBy('id', 'asc')
    .limit(pageSize)
    .offset(pageOffset)
    .execute()
}
```

This produces PostgreSQL SQL equivalent to:

```sql
select "id", "name" from "users"
where "age" > $1
order by "id" asc
limit $2 offset $3
```

The generated Go function uses `QueryContext`, scans the selected fields into a result struct, and checks row and scan errors.

## Supported query subset

- `selectFrom('table')`
- `select(['column', ...])`, including simple `column as alias` entries
- `selectAll()` for a single table
- `where(column, operator, value)` and two-argument equality conditions; `WHERE` is optional
- Scalar query parameters and simple object parameters referenced as `params.field`; object parameters generate a Go struct named from the query function and parameter
- Chained `.where()` calls, which combine with `AND`
- Expression-builder callbacks using `eb(...)`, `eb.and([...])`, and `eb.or([...])`, including nested groups
- Operators: `=`, `!=`, `<>`, `>`, `>=`, `<`, `<=`, `like`, `ilike`, `is`, `is not`, `in`, and `not in`
- Empty arrays for `IN` and `NOT IN` are rejected at compile time by design.
- `orderBy(column[, 'asc' | 'desc'])`, `limit(value)`, and `offset(value)`
- PostgreSQL positional parameters (`$1`, `$2`, ...)

Identifiers in generated SQL are double-quoted. Table names, column names, and aliases in the input must be simple ASCII identifiers. Values are passed as bind parameters rather than interpolated into SQL.

The supported TypeScript-to-Go value mappings are `string` to `string`, `boolean` to `bool`, and `number` to `int64`. For `selectAll()`, the Go scan order follows the column declaration order in the TypeScript database schema; that order must match the database table's column order.

## Phase 1 input contract

Phase 1 accepts static Kysely query chains and values supplied as scalar parameters, direct properties of object parameters, or supported literals. Arithmetic expressions and function calls are intentionally outside the accepted TypeScript input language and are rejected during compilation.

Nested property references are planned for Phase 3 together with JOIN support.

## Current limitations

- PostgreSQL integration has been verified against a real server for both scalar arguments and generated object-parameter structs.
- Object query parameters must have simple declared properties, each with a Phase 1 Go type mapping. Optional or unsupported properties are rejected.
- Query parameter names must map to unique Go identifiers and cannot use Go keywords or names reserved by the generated function body.
- Generated Go declaration collisions are compile errors. Output-file name collisions are reported before files are written.
- `IN` and `NOT IN` values must be literal arrays; array variables are not supported.
- Identifier names must match `[A-Za-z_][A-Za-z0-9_]*`. Schema-qualified names, table aliases, and names containing spaces, punctuation, or Unicode are not supported.
- `selectAll()` takes no arguments and cannot be combined with explicit `select()` calls.
- WHERE callbacks must be concise expression-bodied arrow functions. Block callbacks and dynamic query branching are planned for Phase 3.
- Joins, aggregates, subqueries, and non-SELECT statements are outside the current implementation.
- Nullable, date, decimal, and other non-listed Go type mappings are not supported.

Unsupported syntax is rejected rather than silently omitted.

## Tests

Run the Node.js test suite with:

```sh
npm test
```

The Node.js tests cover TypeScript AST/type analysis, SQL generation, parameter ordering, logical conditions, aliases, `selectAll()`, object parameter property references, Kysely `.compile()` comparisons, and compile-time rejection of expressions outside the Phase 1 grammar, along with other unsupported forms such as array variables in `IN`, block callbacks, joins, and unsupported result types. They do not connect to a PostgreSQL server.

To run the generated query against the local PostgreSQL 19 container, start the Compose service and run:

```sh
npm run test:postgres
```

The integration test uses `DATABASE_URL` when set. Otherwise it connects to `postgres://postgres@127.0.0.1:5432/postgres?sslmode=disable`, matching the local Compose defaults. It requires Go and downloads the `lib/pq` driver on the first run. The test only creates a session-scoped temporary table; it does not modify persistent database objects.

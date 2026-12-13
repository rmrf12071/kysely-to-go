import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from 'kysely'

interface Database {
  users: {
    id: number
    name: string
    age: number
  }
}

const db = new Kysely<Database>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (database) => new PostgresIntrospector(database),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
})

function findUsers(minAge: number, pageSize: number, pageOffset: number) {
  return db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('age', '>', minAge)
    .orderBy('id', 'asc')
    .limit(pageSize)
    .offset(pageOffset)
}

const compiled = findUsers(18, 25, 0).compile()
console.log(JSON.stringify({ sql: compiled.sql, parameters: compiled.parameters }))

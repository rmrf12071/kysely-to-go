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

const minAge = 18
const users = db
  .selectFrom('users')
  .select(['id', 'name'])
  .where('age', '>', minAge)

console.log(JSON.stringify({ sql: users.compile().sql, parameters: users.compile().parameters }))

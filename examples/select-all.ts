import type { Kysely } from 'kysely'

interface Database {
  users: {
    id: number
    name: string
    age: number
  }
}

export async function findUsersOlderThan(db: Kysely<Database>, minAge: number) {
  return db
    .selectFrom('users')
    .selectAll()
    .where('age', '>', minAge)
    .execute()
}

import type { Kysely } from 'kysely'

interface Database {
  users: {
    id: number
    name: string
    age: number
  }
}

export async function findUserLabels(db: Kysely<Database>, minAge: number) {
  return db
    .selectFrom('users')
    .select(['id as userId', 'name as displayName'])
    .where('age', '>', minAge)
    .execute()
}

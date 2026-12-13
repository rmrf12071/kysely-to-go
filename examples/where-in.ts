import type { Kysely } from 'kysely'

interface Database {
  users: {
    age: number
    name: string
  }
}

export async function findUsersInRanges(db: Kysely<Database>) {
  return db
    .selectFrom('users')
    .select(['age', 'name'])
    .where('age', 'in', [18, 21])
    .where('name', 'not in', ['nobody', 'root'])
    .execute()
}

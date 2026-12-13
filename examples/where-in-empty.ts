import type { Kysely } from 'kysely'

interface Database {
  users: { age: number }
}

export async function findUsersWithoutAges(db: Kysely<Database>) {
  return db
    .selectFrom('users')
    .select(['age'])
    .where('age', 'in', [])
    .execute()
}

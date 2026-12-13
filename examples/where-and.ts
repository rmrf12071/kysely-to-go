import type { Kysely } from 'kysely'

interface Database {
  users: {
    age: number
    active: boolean
    name: string
  }
}

export async function findActiveUsers(
  db: Kysely<Database>,
  minAge: number,
  active: boolean,
) {
  return db
    .selectFrom('users')
    .select(['name'])
    .where('age', '>=', minAge)
    .where('active', '=', active)
    .execute()
}

import type { Kysely } from 'kysely'

interface Database {
  users: { id: number; name: string; age: number }
}

export async function listUsers(db: Kysely<Database>) {
  return db
    .selectFrom('users')
    .select(['id', 'name'])
    .orderBy('id', 'asc')
    .execute()
}

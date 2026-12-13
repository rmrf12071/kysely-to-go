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

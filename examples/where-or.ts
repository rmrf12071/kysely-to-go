import type { Kysely } from 'kysely'

interface Database {
  users: {
    id: number
    name: string
    age: number
  }
}

export async function findYoungOrNamed(
  db: Kysely<Database>,
  maxAge: number,
  name: string,
) {
  return db
    .selectFrom('users')
    .select(['id', 'name'])
    .where((eb) => eb.or([
      eb('age', '<', maxAge),
      eb('name', '=', name),
    ]))
    .execute()
}

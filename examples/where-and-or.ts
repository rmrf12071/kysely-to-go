import type { Kysely } from 'kysely'

interface Database {
  users: {
    id: number
    name: string
    age: number
    active: boolean
  }
}

export async function findUsersByAgeOrName(
  db: Kysely<Database>,
  isActive: boolean,
  minAge: number,
  name: string,
) {
  return db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('active', '=', isActive)
    .where((eb) => eb.or([
      eb('age', '>=', minAge),
      eb('name', '=', name),
    ]))
    .execute()
}

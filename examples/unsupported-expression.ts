import type { Kysely } from 'kysely'

interface Database {
  users: { age: number; name: string }
}

export async function unsupportedExpression(db: Kysely<Database>, minAge: number) {
  return db
    .selectFrom('users')
    .select(['name'])
    .where('age', '>', minAge + 1)
    .execute()
}

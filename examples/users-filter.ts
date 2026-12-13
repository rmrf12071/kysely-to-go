import type { Kysely } from 'kysely'

interface Database {
  users: { id: number; name: string; age: number; active: boolean; createdAt: Date }
}

interface UserQueryParams {
  minAge: number
  pageSize: number
  pageOffset: number
}

export async function findUsersByFilter(db: Kysely<Database>, params: UserQueryParams) {
  return db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('age', '>', params.minAge)
    .orderBy('id', 'asc')
    .limit(params.pageSize)
    .offset(params.pageOffset)
    .execute()
}

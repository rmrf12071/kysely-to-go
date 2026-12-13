import { mkdir, writeFile } from 'node:fs/promises'

// Small explicit IR for the accepted Phase 0 query shape.
const query = {
  table: 'users',
  columns: ['id', 'name'],
  predicate: { column: 'age', operator: '>', parameter: 'minAge' },
}

const quote = (identifier) => `"${identifier.replaceAll('"', '""')}"`
const sql = `select ${query.columns.map(quote).join(', ')} from ${quote(query.table)} where ${quote(query.predicate.column)} ${query.predicate.operator} $1`
const go = `package generated

import (
\t"context"
\t"database/sql"
)

type User struct {
\tID int64
\tName string
}

func FindUsers(ctx context.Context, db *sql.DB, minAge int64) ([]User, error) {
\trows, err := db.QueryContext(ctx, \`${sql}\`, minAge)
\tif err != nil { return nil, err }
\tdefer rows.Close()
\tvar result []User
\tfor rows.Next() {
\t\tvar user User
\t\tif err := rows.Scan(&user.ID, &user.Name); err != nil { return nil, err }
\t\tresult = append(result, user)
\t}
\tif err := rows.Err(); err != nil { return nil, err }
\treturn result, nil
}
`

await mkdir('poc/generated', { recursive: true })
await writeFile('poc/generated/users.go', go)
console.log(JSON.stringify({ ir: query, sql }))

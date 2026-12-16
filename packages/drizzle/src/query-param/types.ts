import type { PgColumn } from 'drizzle-orm/pg-core'

export type ColumnMapping<T extends string = string> = Record<T, PgColumn>

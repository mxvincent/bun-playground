import { integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import type { ColumnMapping } from '../src/query-param/types'

export type TestKey = 'id' | 'name' | 'age'

const testTable = pgTable('test', {
	id: uuid('id').primaryKey(),
	name: text('name').notNull(),
	age: integer('age')
})

export const columnMapping: ColumnMapping<TestKey> = {
	id: testTable.id,
	name: testTable.name,
	age: testTable.age
}

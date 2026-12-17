import { expect, test } from 'bun:test'
import { getPostgresConnectionUri } from './data-source'

test('getPostgresConnectionUri() builds the URI from the options', () => {
	expect(
		getPostgresConnectionUri({ username: 'user', password: 'secret', host: 'db', port: 6543, database: 'app' })
	).toBe('postgres://user:secret@db:6543/app')
})

test('getPostgresConnectionUri() defaults to localhost:5432 and a database named after the user', () => {
	expect(getPostgresConnectionUri({ username: 'user', password: 'secret' })).toBe(
		'postgres://user:secret@localhost:5432/user'
	)
})

test('getPostgresConnectionUri() encodes the credentials', () => {
	expect(getPostgresConnectionUri({ username: 'us@r', password: 'p@ss:w/rd', host: 'db', database: 'app' })).toBe(
		'postgres://us%40r:p%40ss%3Aw%2Frd@db:5432/app'
	)
})

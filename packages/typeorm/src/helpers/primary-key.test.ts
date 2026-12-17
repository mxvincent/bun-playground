import { beforeEach, describe, expect, test } from 'bun:test'
import { Author } from '#test-helpers/entities'
import { TypeormInvalidPrimaryKeyError } from '../errors/invalid-primary-key'
import { TypeormPrimaryKeyNotConfiguredError } from '../errors/primary-key-not-configured'
import { getPrimaryKeyColumns, primaryKeys, setPrimaryKeyColumns } from './primary-key'

beforeEach(() => {
	primaryKeys.delete(Author)
})

describe('set sortable paths', () => {
	test('sets the map entry', () => {
		setPrimaryKeyColumns(Author, ['id'])
		expect(primaryKeys.get(Author)).toEqual(['id'])
	})
	test('throws an error without a column', () => {
		expect(() => setPrimaryKeyColumns(Author, [])).toThrow(
			expect.objectContaining({
				constructor: TypeormInvalidPrimaryKeyError,
				entityName: 'Author',
				message: 'Keys should be a non empty array of string.'
			})
		)
	})
})

describe('get primary key', () => {
	test('returns the primary key', () => {
		primaryKeys.set(Author, ['id'])
		expect(getPrimaryKeyColumns(Author)).toEqual(['id'])
	})
	test('throws an error if the key is not configured', () => {
		expect(() => getPrimaryKeyColumns(Author)).toThrow(
			expect.objectContaining({
				constructor: TypeormPrimaryKeyNotConfiguredError,
				entityName: 'Author',
				message: 'Primary key is not configured for Author'
			})
		)
	})
})

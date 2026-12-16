import { beforeEach, describe, expect, test } from 'bun:test'
import type { KeyOf } from '@package/core'
import { Sort } from '@package/query-params'
import { Author } from '#test-helpers/entities'
import { defaultSort, getAliasedPath, getDefaultSort, mergePrimaryKeySorts, setDefaultSort } from './sort-path'

beforeEach(() => {
	defaultSort.delete(Author)
})

describe('set default sort', () => {
	test('should set map entry', () => {
		setDefaultSort(Author, [Sort.desc('createdAt')])
		expect(defaultSort.get(Author)).toEqual([Sort.desc('createdAt')])
	})
})

describe('get default sort', () => {
	test('should return custom sort options', () => {
		defaultSort.set(Author, [Sort.desc('createdAt')])
		expect(getDefaultSort(Author)).toEqual([Sort.desc('createdAt')])
	})
	test('should return empty array as default', () => {
		expect(getDefaultSort(Author)).toEqual([])
	})
})

describe('getAliasedPath()', () => {
	test('should add the alias at the beginning when path only contains a field', async () => {
		expect(getAliasedPath('test', 'alias')).toBe('alias.test')
	})
	test('should not add alias when path contains nested fields', async () => {
		expect(getAliasedPath('other.test', 'alias')).toBe('other.test')
	})
})

describe('mergePrimaryKeySorts()', () => {
	type Pet = {
		id: string
		name: string
	}

	test('should fail when `primaryKeyColumns` array is empty', () => {
		const sorts: Sort<KeyOf<Pet>>[] = []
		expect(() => mergePrimaryKeySorts(sorts, [] as never)).toThrow(
			expect.objectContaining({
				constructor: Error,
				message: 'Invariant failed: Argument primaryKeyColumns should be a non empty array'
			})
		)
	})

	test('should append primary key sort', async () => {
		const sorts: Sort<KeyOf<Pet>>[] = []
		expect(mergePrimaryKeySorts(sorts, ['id'])).toStrictEqual([Sort.asc('id')])
	})

	test('should not override primary key sort', async () => {
		const sorts: Sort<KeyOf<Pet>>[] = [Sort.asc('id')]
		expect(mergePrimaryKeySorts(sorts, ['id'])).toStrictEqual([Sort.asc('id')])
	})

	test('should not mutation sorts argument', async () => {
		const sorts: Sort<KeyOf<Pet>>[] = []
		mergePrimaryKeySorts(sorts, ['id'])
		expect(sorts).toEqual([])
	})
})

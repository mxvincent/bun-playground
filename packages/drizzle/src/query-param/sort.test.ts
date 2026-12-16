import { describe, expect, test } from 'bun:test'
import { Sort } from '@package/query-params'
import { QueryStringParameterValidationError } from '@package/query-params-serializer'
import { columnMapping } from '#test-helpers/column-mapping'
import { isMappedColumn, validateSort, validateSorts } from './sort'

describe('isMappedColumn()', () => {
	test('returns true for a mapped column', () => {
		expect(isMappedColumn(Sort.asc('id'), columnMapping)).toBe(true)
	})
	test('returns false for an unmapped column', () => {
		expect(isMappedColumn(Sort.asc('unknown'), columnMapping)).toBe(false)
	})
})

describe('validateSort()', () => {
	test('returns the sort when its path is mapped', () => {
		const sort = Sort.asc('id')
		expect(validateSort(sort, columnMapping)).toBe(sort)
	})
	test('rejects a sort on an unmapped path', () => {
		expect(() => validateSort(Sort.asc('unknown'), columnMapping)).toThrow(
			expect.objectContaining({
				constructor: QueryStringParameterValidationError,
				message: 'Invalid sort',
				errors: ['asc:unknown']
			})
		)
	})
})

describe('validateSorts()', () => {
	test('returns the sorts when every path is mapped', () => {
		const sorts = [Sort.asc('id'), Sort.desc('name')]
		expect(validateSorts(sorts, columnMapping)).toEqual(sorts)
	})
	test('rejects the sorts when one path is unmapped', () => {
		const sorts = [Sort.asc('id'), Sort.asc('unknown')]
		expect(() => validateSorts(sorts, columnMapping)).toThrow(
			expect.objectContaining({
				constructor: QueryStringParameterValidationError,
				message: 'Invalid sort',
				errors: ['asc:unknown']
			})
		)
	})
	test('lists every unmapped sort in the error', () => {
		const sorts = [Sort.asc('unknown'), Sort.desc('invalid')]
		expect(() => validateSorts(sorts, columnMapping)).toThrow(
			expect.objectContaining({
				constructor: QueryStringParameterValidationError,
				message: 'Invalid sort',
				errors: ['asc:unknown', 'desc:invalid']
			})
		)
	})
})

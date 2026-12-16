import { describe, expect, it } from 'bun:test'
import { Sort } from '@package/query-params'
import { QueryStringParameterValidationError } from '@package/query-params-serializer'
import { columnMapping } from '#test-helpers/column-mapping'
import { isMappedColumn, validateSort, validateSorts } from './sort'

describe('isMappedColumn()', () => {
	it('should return true for a mapped column', () => {
		expect(isMappedColumn(Sort.asc('id'), columnMapping)).toBe(true)
	})
	it('should return false for an unmapped column', () => {
		expect(isMappedColumn(Sort.asc('unknown'), columnMapping)).toBe(false)
	})
})

describe('validateSort()', () => {
	it('should return the sort when path is mapped', () => {
		const sort = Sort.asc('id')
		expect(validateSort(sort, columnMapping)).toBe(sort)
	})
	it('should throw when path is not mapped', () => {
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
	it('should return sorts when all paths are mapped', () => {
		const sorts = [Sort.asc('id'), Sort.desc('name')]
		expect(validateSorts(sorts, columnMapping)).toEqual(sorts)
	})
	it('should throw when any path is not mapped', () => {
		const sorts = [Sort.asc('id'), Sort.asc('unknown')]
		expect(() => validateSorts(sorts, columnMapping)).toThrow(
			expect.objectContaining({
				constructor: QueryStringParameterValidationError,
				message: 'Invalid sort',
				errors: ['asc:unknown']
			})
		)
	})
	it('should collect all invalid sorts before throwing', () => {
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

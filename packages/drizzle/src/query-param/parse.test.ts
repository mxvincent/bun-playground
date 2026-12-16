import { describe, expect, it } from 'bun:test'
import { Pagination, Sort } from '@package/query-params'
import { QueryStringParameterValidationError } from '@package/query-params-serializer'
import { columnMapping } from '#test-helpers/column-mapping'
import { parseAndValidateQueryParameters } from './parse'

describe('parseAndValidateQueryParameters()', () => {
	it('should parse and validate with default options', () => {
		const result = parseAndValidateQueryParameters(
			{},
			{
				defaultSort: Sort.asc('id'),
				defaultPaginationSize: 10,
				columnMapping
			}
		)
		expect(result.pagination).toBeInstanceOf(Pagination)
		expect(result.filters).toEqual([])
		expect(result.sorts).toEqual([Sort.asc('id')])
	})

	it('should use custom pagination size', () => {
		const result = parseAndValidateQueryParameters(
			{ size: 25 },
			{
				defaultSort: Sort.asc('id'),
				defaultPaginationSize: 10,
				columnMapping
			}
		)
		expect(result.pagination.size).toBe(25)
	})

	it('should parse cursor from after parameter', () => {
		const result = parseAndValidateQueryParameters(
			{ after: 'cursor-value' },
			{
				defaultSort: Sort.asc('id'),
				defaultPaginationSize: 10,
				columnMapping
			}
		)
		expect(result.pagination.cursor).toBe('cursor-value')
	})

	it('should throw for invalid sort paths', () => {
		expect(() =>
			parseAndValidateQueryParameters(
				{ sorts: 'asc(unknown)' },
				{
					defaultSort: Sort.asc('id'),
					defaultPaginationSize: 10,
					columnMapping
				}
			)
		).toThrow(
			expect.objectContaining({
				constructor: QueryStringParameterValidationError,
				message: 'Invalid sort',
				errors: ['asc:unknown']
			})
		)
	})

	it('should throw for invalid filter paths', () => {
		expect(() =>
			parseAndValidateQueryParameters(
				{ filters: 'equal(unknown,dmFsdWU)' },
				{
					defaultSort: Sort.asc('id'),
					defaultPaginationSize: 10,
					columnMapping
				}
			)
		).toThrow(
			expect.objectContaining({
				constructor: QueryStringParameterValidationError,
				message: 'Invalid filter',
				errors: ['equal:unknown']
			})
		)
	})
})

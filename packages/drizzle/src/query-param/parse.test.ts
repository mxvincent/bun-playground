import { describe, expect, test } from 'bun:test'
import { ComparisonFilter, LogicalFilter, Pagination, Sort } from '@package/query-params'
import { QueryStringParameterValidationError } from '@package/query-params-serializer'
import { columnMapping, type TestKey } from '#test-helpers/column-mapping'
import { parseAndValidateQueryParameters } from './parse'

describe('parseAndValidateQueryParameters()', () => {
	test('applies the default sort and an empty filter list', () => {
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

	test('takes the page size from the query', () => {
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

	test('takes the cursor from the after parameter', () => {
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

	test('rejects a sort on an unmapped path', () => {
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

	test('rejects a filter on an unmapped path', () => {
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

	test('returns the filters when every path is mapped', () => {
		const result = parseAndValidateQueryParameters(
			{ filters: 'and(equal(name,dmFsdWU),null(age))' },
			{
				defaultSort: Sort.asc<TestKey>('id'),
				defaultPaginationSize: 10,
				columnMapping
			}
		)
		expect(result.filters).toEqual([
			LogicalFilter.and([ComparisonFilter.equal('name', 'value'), ComparisonFilter.null('age')])
		])
	})

	test('rejects a filter on an unmapped path nested in a logical filter', () => {
		expect(() =>
			parseAndValidateQueryParameters(
				{ filters: 'and(equal(name,dmFsdWU),or(equal(unknown,dmFsdWU)))' },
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

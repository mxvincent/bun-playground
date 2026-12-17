import { describe, expect, test } from 'bun:test'
import {
	ArrayComparisonFilter,
	ComparisonFilter,
	type Filter,
	LogicalFilter,
	NullComparisonFilter,
	ValueComparisonFilter
} from './filters'
import { ComparisonOperator, LogicalOperator } from './operators'

describe('ComparisonFilter factories', () => {
	test.each([
		[ComparisonFilter.equal, ComparisonOperator.EQUAL],
		[ComparisonFilter.notEqual, ComparisonOperator.NOT_EQUAL],
		[ComparisonFilter.lessThan, ComparisonOperator.LESS_THAN],
		[ComparisonFilter.lessThanOrEqual, ComparisonOperator.LESS_THAN_OR_EQUAL],
		[ComparisonFilter.greaterThan, ComparisonOperator.GREATER_THAN],
		[ComparisonFilter.greaterThanOrEqual, ComparisonOperator.GREATER_THAN_OR_EQUAL],
		[ComparisonFilter.like, ComparisonOperator.LIKE],
		[ComparisonFilter.notLike, ComparisonOperator.NOT_LIKE],
		[ComparisonFilter.match, ComparisonOperator.MATCH],
		[ComparisonFilter.insensitiveMatch, ComparisonOperator.INSENSITIVE_MATCH]
	] as const)('creates a value filter with the %p operator', (factory, operator) => {
		expect(factory('path', 'value')).toStrictEqual(new ValueComparisonFilter(operator, 'path', 'value'))
	})

	test.each([
		[ComparisonFilter.in, ComparisonOperator.IN],
		[ComparisonFilter.notIn, ComparisonOperator.NOT_IN]
	] as const)('creates an array filter with the %p operator', (factory, operator) => {
		expect(factory('path', ['a'])).toStrictEqual(new ArrayComparisonFilter(operator, 'path', ['a']))
	})

	test.each([
		[ComparisonFilter.null, ComparisonOperator.NULL],
		[ComparisonFilter.notNull, ComparisonOperator.NOT_NULL]
	] as const)('creates a null filter with the %p operator', (factory, operator) => {
		expect(factory('path')).toStrictEqual(new NullComparisonFilter(operator, 'path'))
	})
})

describe('LogicalFilter factories', () => {
	const filters = [ComparisonFilter.null('path')]

	test.each([
		[LogicalFilter.and, LogicalOperator.AND],
		[LogicalFilter.or, LogicalOperator.OR]
	] as const)('creates a logical filter with the %p operator', (factory, operator) => {
		expect(factory(filters)).toStrictEqual(new LogicalFilter(operator, filters))
	})
})

describe('toJSON()', () => {
	test('serializes a value filter', () => {
		expect<unknown>(ComparisonFilter.equal('path', 'a').toJSON()).toStrictEqual({
			type: 'comparison',
			operator: 'equal',
			path: 'path',
			value: 'a'
		})
	})

	test('serializes an array filter', () => {
		expect<unknown>(ComparisonFilter.in('path', ['a']).toJSON()).toStrictEqual({
			type: 'comparison',
			operator: 'in',
			path: 'path',
			values: ['a']
		})
	})

	test('serializes a null filter', () => {
		expect<unknown>(ComparisonFilter.null('path').toJSON()).toStrictEqual({
			type: 'comparison',
			operator: 'null',
			path: 'path'
		})
	})

	test('serializes the nested filters of a logical filter', () => {
		expect<unknown>(LogicalFilter.or([ComparisonFilter.null('path')]).toJSON()).toStrictEqual({
			type: 'logical',
			operator: 'or',
			filters: [{ type: 'comparison', operator: 'null', path: 'path' }]
		})
	})
})

describe('toString()', () => {
	test.each<{ filter: Filter; expected: string; description: string }>([
		{ filter: ComparisonFilter.equal('path', 'a'), expected: 'equal:path', description: 'a value filter' },
		{ filter: ComparisonFilter.notIn('path', ['a', 'b']), expected: 'notIn:path', description: 'an array filter' },
		{ filter: ComparisonFilter.notNull('path'), expected: 'notNull:path', description: 'a null filter' },
		{
			filter: LogicalFilter.or([ComparisonFilter.equal('a', 'a'), LogicalFilter.and([ComparisonFilter.null('b')])]),
			expected: 'or(equal:a,and(null:b))',
			description: 'the nested filters of a logical filter'
		}
	])('names $description', ({ filter, expected }) => {
		expect(filter.toString()).toBe(expected)
	})
})

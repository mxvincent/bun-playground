import { describe, expect, test } from 'bun:test'
import { ComparisonFilter, type Filter, LogicalFilter } from '@package/query-params'
import { PgDialect } from 'drizzle-orm/pg-core'
import { columnMapping, type TestKey } from '#test-helpers/column-mapping'
import { DrizzleUnsupportedFilterError } from '../errors/unsupported-filter'
import { transformFilter, transformFilters } from './filter'

const toSql = (filter: Filter<TestKey>) => new PgDialect().sqlToQuery(transformFilter(filter, columnMapping))

describe('transformFilter()', () => {
	test('rejects a comparison operator without SQL translation', () => {
		const filter = Object.assign(ComparisonFilter.equal<TestKey>('name', 'v'), { operator: 'unsupported' })
		expect(() => transformFilter(filter as ComparisonFilter<TestKey>, columnMapping)).toThrow(
			expect.objectContaining({
				constructor: DrizzleUnsupportedFilterError,
				message: 'Filter is not configured',
				operator: 'unsupported',
				path: 'name'
			})
		)
	})

	test.each<[ComparisonFilter<TestKey>, string]>([
		[ComparisonFilter.equal('name', 'v'), '"test"."name" = $1'],
		[ComparisonFilter.notEqual('name', 'v'), '"test"."name" <> $1'],
		[ComparisonFilter.greaterThan('name', 'v'), '"test"."name" > $1'],
		[ComparisonFilter.greaterThanOrEqual('name', 'v'), '"test"."name" >= $1'],
		[ComparisonFilter.lessThan('name', 'v'), '"test"."name" < $1'],
		[ComparisonFilter.lessThanOrEqual('name', 'v'), '"test"."name" <= $1'],
		[ComparisonFilter.like('name', 'v'), '"test"."name" like $1'],
		[ComparisonFilter.notLike('name', 'v'), '"test"."name" not like $1'],
		[ComparisonFilter.match('name', 'v'), 'cast("test"."name" as text) ~ $1'],
		[ComparisonFilter.insensitiveMatch('name', 'v'), 'cast("test"."name" as text) ~* $1']
	])('translates %p into %p', (filter, sql) => {
		expect(toSql(filter)).toMatchObject({ sql, params: ['v'] })
	})

	test.each<[ComparisonFilter<TestKey>, string]>([
		[ComparisonFilter.in('name', ['a', 'b']), '"test"."name" in ($1, $2)'],
		[ComparisonFilter.notIn('name', ['a', 'b']), '"test"."name" not in ($1, $2)']
	])('translates %p into %p', (filter, sql) => {
		expect(toSql(filter)).toMatchObject({ sql, params: ['a', 'b'] })
	})

	test.each<[ComparisonFilter<TestKey>, string]>([
		[ComparisonFilter.null('name'), '"test"."name" is null'],
		[ComparisonFilter.notNull('name'), '"test"."name" is not null']
	])('translates %p into %p', (filter, sql) => {
		expect(toSql(filter)).toMatchObject({ sql, params: [] })
	})

	test.each<[Filter<TestKey>, string]>([
		[
			LogicalFilter.and([ComparisonFilter.equal('name', 'a'), ComparisonFilter.null('age')]),
			'("test"."name" = $1 and "test"."age" is null)'
		],
		[
			LogicalFilter.or([ComparisonFilter.equal('name', 'a'), ComparisonFilter.null('age')]),
			'("test"."name" = $1 or "test"."age" is null)'
		],
		[
			LogicalFilter.and([
				LogicalFilter.or([ComparisonFilter.equal('name', 'a'), ComparisonFilter.null('age')]),
				ComparisonFilter.notNull('id')
			]),
			'(("test"."name" = $1 or "test"."age" is null) and "test"."id" is not null)'
		]
	])('translates the logical filter %p into %p', (filter, sql) => {
		expect(toSql(filter).sql).toBe(sql)
	})
})

describe('transformFilters()', () => {
	test('returns an empty array for undefined filters', () => {
		expect(transformFilters(undefined, columnMapping)).toEqual([])
	})
	test('translates each filter of a list', () => {
		const filters = [ComparisonFilter.equal('name', 'a'), ComparisonFilter.greaterThan('age', '10')]
		const result = transformFilters(filters, columnMapping)
		expect(result).toHaveLength(2)
	})
})

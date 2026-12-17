import { describe, expect, test } from 'bun:test'
import { ComparisonFilter, LogicalFilter } from '@package/query-params'
import { filterArrayWith } from './filter'

interface TestItem {
	id: string
	createdAt: Date
	name: string
	age: number
	city: string | null
}

const resources: TestItem[] = [
	{
		id: '1',
		createdAt: new Date('2000-01-01T00:00:01'),
		name: 'Alice',
		age: 25,
		city: 'Paris'
	},
	{
		id: '2',
		createdAt: new Date('2000-01-01T00:00:02'),
		name: 'Bob',
		age: 30,
		city: 'London'
	},
	{
		id: '3',
		createdAt: new Date('2000-01-01T00:00:03'),
		name: 'Charlie',
		age: 35,
		city: 'Paris'
	},
	{
		id: '4',
		createdAt: new Date('2000-01-01T00:00:04'),
		name: 'David',
		age: 25,
		city: 'Berlin'
	},
	{
		id: '5',
		createdAt: new Date('2000-01-01T00:00:05'),
		name: 'Eve',
		age: 40,
		city: null
	}
]

describe('comparison filters', () => {
	test('equal filter', () => {
		const filters = [ComparisonFilter.equal('age', '25')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(2)
		expect(result).toEqual([
			{
				id: '1',
				createdAt: new Date('2000-01-01T00:00:01'),
				name: 'Alice',
				age: 25,
				city: 'Paris'
			},
			{
				id: '4',
				createdAt: new Date('2000-01-01T00:00:04'),
				name: 'David',
				age: 25,
				city: 'Berlin'
			}
		])
	})

	test('not equal filter', () => {
		const filters = [ComparisonFilter.notEqual('age', '25')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(3)
		expect(result.map((r) => r.name)).toEqual(['Bob', 'Charlie', 'Eve'])
	})

	test('greater than filter', () => {
		const filters = [ComparisonFilter.greaterThan('age', '30')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(2)
		expect(result.map((r) => r.name)).toEqual(['Charlie', 'Eve'])
	})

	test('greater than or equal filter', () => {
		const filters = [ComparisonFilter.greaterThanOrEqual('age', '35')]
		const result = filterArrayWith(resources, filters)

		expect(result.map((r) => r.name)).toEqual(['Charlie', 'Eve'])
	})

	test('less than filter', () => {
		const filters = [ComparisonFilter.lessThan('age', '30')]
		const result = filterArrayWith(resources, filters)

		expect(result.map((r) => r.name)).toEqual(['Alice', 'David'])
	})

	test('less than or equal filter', () => {
		const filters = [ComparisonFilter.lessThanOrEqual('age', '30')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(3)
		expect(result.map((r) => r.name)).toEqual(['Alice', 'Bob', 'David'])
	})

	test('like filter', () => {
		const filters = [ComparisonFilter.like('name', '%a%')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(2)
		expect(result.map((r) => r.name)).toEqual(['Charlie', 'David'])
	})

	test('not like filter', () => {
		const filters = [ComparisonFilter.notLike('name', '%a%')]
		const result = filterArrayWith(resources, filters)

		expect(result.map((r) => r.name)).toEqual(['Alice', 'Bob', 'Eve'])
	})

	test('match filter (regex)', () => {
		const filters = [ComparisonFilter.match('name', '^[A-C]')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(3)
		expect(result.map((r) => r.name)).toEqual(['Alice', 'Bob', 'Charlie'])
	})

	test('insensitive match filter (regex)', () => {
		const filters = [ComparisonFilter.insensitiveMatch('name', '^alice$')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(1)
		expect(result[0]).toHaveProperty('name', 'Alice')
	})

	test('in filter', () => {
		const filters = [ComparisonFilter.in('city', ['Paris', 'Berlin'])]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(3)
		expect(result.map((r) => r.name)).toEqual(['Alice', 'Charlie', 'David'])
	})

	test('not in filter', () => {
		const filters = [ComparisonFilter.notIn('city', ['Paris', 'Berlin'])]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(2)
		expect(result.map((r) => r.name)).toEqual(['Bob', 'Eve'])
	})

	test('null filter', () => {
		const filters = [ComparisonFilter.null('city')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(1)

		expect(result[0]).toHaveProperty('name', 'Eve')
	})

	test('not null filter', () => {
		const filters = [ComparisonFilter.notNull('city')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(4)
		expect(result.map((r) => r.name)).toEqual(['Alice', 'Bob', 'Charlie', 'David'])
	})
})

describe('logical filters', () => {
	test('multiple filters with AND', () => {
		const filters = [ComparisonFilter.equal('city', 'Paris'), ComparisonFilter.greaterThan('age', '25')]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(1)
		expect(result[0]).toHaveProperty('name', 'Charlie')
	})

	test('logical OR filter', () => {
		const filters = [
			LogicalFilter.or([ComparisonFilter.equal('city', 'Paris'), ComparisonFilter.equal('city', 'Berlin')])
		]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(3)
		expect(result.map((r) => r.name)).toEqual(['Alice', 'Charlie', 'David'])
	})

	test('logical AND filter', () => {
		const filters = [
			LogicalFilter.and([ComparisonFilter.equal('city', 'Paris'), ComparisonFilter.greaterThan('age', '25')])
		]
		const result = filterArrayWith(resources, filters)

		expect(result).toHaveLength(1)
		expect(result[0]).toHaveProperty('name', 'Charlie')
	})

	test('nested logical filters with unique values', () => {
		const result = filterArrayWith(
			[
				{
					id: '1',
					createdAt: '2020-01-01T00:00:01.000Z'
				},
				{
					id: '2',
					createdAt: '2020-01-01T00:00:02.000Z'
				},
				{
					id: '3',
					createdAt: '2020-01-01T00:00:03.000Z'
				}
			],
			[
				LogicalFilter.or([
					ComparisonFilter.greaterThan('createdAt', '2020-01-01T00:00:01.000Z'),
					LogicalFilter.and([
						ComparisonFilter.equal('createdAt', '2020-01-01T00:00:01.000Z'),
						ComparisonFilter.greaterThan('id', '1')
					])
				])
			]
		)

		expect(result).toEqual([
			{
				id: '2',
				createdAt: '2020-01-01T00:00:02.000Z'
			},
			{
				id: '3',
				createdAt: '2020-01-01T00:00:03.000Z'
			}
		])
	})

	test('nested logical filters with non unique values', () => {
		const result = filterArrayWith(
			[
				{
					id: '1',
					createdAt: '2020-01-01T00:00:00.000Z'
				},
				{
					id: '2',
					createdAt: '2020-01-01T00:00:00.000Z'
				},
				{
					id: '3',
					createdAt: '2020-01-01T00:00:00.000Z'
				}
			],
			[
				LogicalFilter.or([
					ComparisonFilter.greaterThan('createdAt', '2020-01-01T00:00:00:000Z'),
					LogicalFilter.and([
						ComparisonFilter.equal('createdAt', '2020-01-01T00:00:00.000Z'),
						ComparisonFilter.greaterThan('id', '2')
					])
				])
			]
		)

		expect(result).toEqual([
			{
				id: '3',
				createdAt: '2020-01-01T00:00:00.000Z'
			}
		])
	})
})

test('empty filters returns all items', () => {
	const result = filterArrayWith(resources, [])

	expect(result).toHaveLength(5)
	expect(result).toEqual(resources)
})

describe('typed comparisons', () => {
	const items = [
		{ id: '1', age: 9, createdAt: new Date('2020-01-01T00:00:00.000Z') },
		{ id: '2', age: 10, createdAt: new Date('2020-01-02T00:00:00.000Z') }
	]
	const ids = (filter: Parameters<typeof filterArrayWith<(typeof items)[number]>>[1][number]) =>
		filterArrayWith(items, [filter]).map(({ id }) => id)

	test('compares numbers as numbers', () => {
		expect(ids(ComparisonFilter.greaterThan('age', '9'))).toEqual(['2'])
	})

	test('matches a number in a list', () => {
		expect(ids(ComparisonFilter.in('age', ['10']))).toEqual(['2'])
	})

	test('compares dates as timestamps', () => {
		expect(ids(ComparisonFilter.lessThan('createdAt', '2020-01-02'))).toEqual(['1'])
	})

	test('matches a date written without milliseconds', () => {
		expect(ids(ComparisonFilter.equal('createdAt', '2020-01-01T00:00:00Z'))).toEqual(['1'])
	})

	test('matches nothing when the filter value cannot be parsed as the item type', () => {
		expect(ids(ComparisonFilter.lessThan('age', 'abc'))).toEqual([])
	})
})

describe('boolean values', () => {
	const items = [
		{ id: '1', active: true },
		{ id: '2', active: false },
		{ id: '3', active: null }
	]

	test('notNull keeps true and false', () => {
		expect(filterArrayWith(items, [ComparisonFilter.notNull('active')]).map(({ id }) => id)).toEqual(['1', '2'])
	})

	test.each([
		['true', ['1']],
		['false', ['2']]
	])('equal matches %p', (value, expected) => {
		expect(filterArrayWith(items, [ComparisonFilter.equal('active', value)]).map(({ id }) => id)).toEqual(expected)
	})
})

describe('like patterns', () => {
	const items = [{ name: 'a' }, { name: 'ab' }, { name: 'ba' }, { name: '%' }]
	const names = (pattern: string) =>
		filterArrayWith(items, [ComparisonFilter.like('name', pattern)]).map(({ name }) => name)

	test.each([
		['a', ['a']],
		['a%', ['a', 'ab']],
		['%a', ['a', 'ba']],
		['_a', ['ba']],
		['\\%', ['%']]
	])('%p matches %p', (pattern, expected) => {
		expect(names(pattern)).toEqual(expected)
	})
})

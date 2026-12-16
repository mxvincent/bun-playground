import { afterAll, expect, spyOn, test } from 'bun:test'
import { ComparisonFilter, LogicalFilter } from '@package/query-params'
import { useDatabaseContext } from '#test-helpers/database'
import { Author } from '#test-helpers/entities'
import { applyFilters } from './apply-filters'
import { QueryUtils } from './generate-parameter-name'

const database = useDatabaseContext()

const generateParameterNameSpy = spyOn(QueryUtils, 'generateParameterName').mockImplementation(() => 'parameter')

afterAll(() => {
	generateParameterNameSpy.mockRestore()
})

// The SQL of each operator is covered by comparison.test.ts: only the composition is tested here
test('adds a comparison string to a query', () => {
	const queryBuilder = database.manager.createQueryBuilder(Author, 'author').select('id')
	const queryStringBase = queryBuilder.getQuery()
	applyFilters(queryBuilder, [ComparisonFilter.equal('author.a', 'value')])
	expect(queryBuilder.getQuery()).toEqual(`${queryStringBase} WHERE author.a = :parameter`)
})

test('adds many comparison strings to a query', async () => {
	const queryBuilder = database.manager.createQueryBuilder(Author, 'author').select('id')
	const queryStringBase = queryBuilder.getQuery()
	applyFilters(queryBuilder, [ComparisonFilter.equal('author.a', 'value'), ComparisonFilter.equal('author.b', 'value')])
	expect(queryBuilder.getQuery()).toEqual(`${queryStringBase} WHERE author.a = :parameter AND author.b = :parameter`)
})

test('applies an `or` filter at the root', async () => {
	const queryBuilder = database.manager.createQueryBuilder(Author, 'author').select('id')
	const queryStringBase = queryBuilder.getQuery()
	applyFilters(queryBuilder, [
		LogicalFilter.or([ComparisonFilter.equal('author.a', 'value'), ComparisonFilter.equal('author.b', 'value')])
	])
	expect(queryBuilder.getQuery()).toEqual(`${queryStringBase} WHERE (author.a = :parameter OR author.b = :parameter)`)
})

test('applies a nested logical filter', async () => {
	const queryBuilder = database.manager.createQueryBuilder(Author, 'author').select('id')
	const queryStringBase = queryBuilder.getQuery()
	applyFilters(queryBuilder, [
		LogicalFilter.or([ComparisonFilter.equal('author.a', 'value'), ComparisonFilter.equal('author.b', 'value')]),
		ComparisonFilter.equal('author.c', 'value')
	])
	expect(queryBuilder.getQuery()).toEqual(
		`${queryStringBase} WHERE (author.a = :parameter OR author.b = :parameter) AND author.c = :parameter`
	)
})

test('applies a logical filter nested in an `or` filter', async () => {
	const queryBuilder = database.manager.createQueryBuilder(Author, 'author').select('id')
	const queryStringBase = queryBuilder.getQuery()
	applyFilters(queryBuilder, [
		LogicalFilter.or([
			ComparisonFilter.equal('author.a', 'value'),
			LogicalFilter.and([ComparisonFilter.equal('author.b', 'value'), ComparisonFilter.equal('author.c', 'value')])
		])
	])
	expect(queryBuilder.getQuery()).toEqual(
		`${queryStringBase} WHERE (author.a = :parameter OR (author.b = :parameter AND author.c = :parameter))`
	)
})

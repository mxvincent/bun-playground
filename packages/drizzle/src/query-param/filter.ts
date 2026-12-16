import { invariant } from '@package/core'
import {
	ComparisonOperator,
	type Filter,
	isArrayComparisonFilter,
	isLogicalFilter,
	isNullComparisonFilter,
	isValueComparisonFilter,
	LogicalOperator
} from '@package/query-params'
import { QueryStringParameterValidationError } from '@package/query-params-serializer'
import * as SQLCondition from 'drizzle-orm/sql/expressions/conditions'
import { type SQL, sql } from 'drizzle-orm/sql/sql'
import { DrizzleUnsupportedFilterError } from '../errors/unsupported-filter'
import type { ColumnMapping } from './types'

export const transformFilter = <Key extends string>(filter: Filter<Key>, columns: ColumnMapping<Key>): SQL => {
	if (isLogicalFilter(filter)) {
		switch (filter.operator) {
			case LogicalOperator.AND:
				return SQLCondition.and(...filter.filters.map((filter) => transformFilter(filter, columns))) as SQL
			case LogicalOperator.OR:
				return SQLCondition.or(...filter.filters.map((filter) => transformFilter(filter, columns))) as SQL
		}
	}
	const column = invariant(columns[filter.path])
	if (isValueComparisonFilter(filter)) {
		switch (filter.operator) {
			case ComparisonOperator.EQUAL:
				return SQLCondition.eq(column, filter.value)
			case ComparisonOperator.NOT_EQUAL:
				return SQLCondition.ne(column, filter.value)
			case ComparisonOperator.GREATER_THAN:
				return SQLCondition.gt(column, filter.value)
			case ComparisonOperator.GREATER_THAN_OR_EQUAL:
				return SQLCondition.gte(column, filter.value)
			case ComparisonOperator.LESS_THAN:
				return SQLCondition.lt(column, filter.value)
			case ComparisonOperator.LESS_THAN_OR_EQUAL:
				return SQLCondition.lte(column, filter.value)
			case ComparisonOperator.LIKE:
				return SQLCondition.like(column, filter.value)
			case ComparisonOperator.NOT_LIKE:
				return SQLCondition.notLike(column, filter.value)
			// POSIX regular expressions, on the text form of the column like @package/typeorm
			case ComparisonOperator.MATCH:
				return sql`cast(${column} as text) ~ ${filter.value}`
			case ComparisonOperator.INSENSITIVE_MATCH:
				return sql`cast(${column} as text) ~* ${filter.value}`
		}
	}
	if (isArrayComparisonFilter(filter)) {
		switch (filter.operator) {
			case ComparisonOperator.IN:
				return SQLCondition.inArray(column, filter.values)
			case ComparisonOperator.NOT_IN:
				return SQLCondition.notInArray(column, filter.values)
		}
	}
	if (isNullComparisonFilter(filter)) {
		switch (filter.operator) {
			case ComparisonOperator.NULL:
				return SQLCondition.isNull(column)
			case ComparisonOperator.NOT_NULL:
				return SQLCondition.isNotNull(column)
		}
	}
	throw new DrizzleUnsupportedFilterError(filter)
}
export const transformFilters = <Key extends string>(
	filters: Filter<Key>[] | undefined,
	columnMapping: ColumnMapping<Key>
): SQL[] => {
	return filters ? filters.map((filter) => transformFilter(filter, columnMapping)) : []
}

export const validateFilters = <Key extends string>(filters: Filter[], columns: ColumnMapping<Key>): Filter<Key>[] => {
	for (const filter of filters) {
		if (isLogicalFilter(filter)) {
			validateFilters(filter.filters, columns)
		} else {
			if (filter.path in columns) {
				continue
			}
			throw new QueryStringParameterValidationError('Invalid filter', [filter.toString()])
		}
	}
	return filters as Filter<Key>[]
}

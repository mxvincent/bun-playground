import { type Filter, isLogicalFilter, Pagination, type Sort } from '@package/query-params'
import { parseFilters, parseSorts, QueryStringParameterValidationError } from '@package/query-params-serializer'
import { validateSorts } from './sort'
import type { ColumnMapping } from './types'

const validateFilters = <Key extends string>(filters: Filter[], columns: ColumnMapping<Key>): Filter<Key>[] => {
	for (const filter of filters) {
		if (isLogicalFilter(filter)) {
			validateFilters(filter.filters, columns)
		} else if (!(filter.path in columns)) {
			throw new QueryStringParameterValidationError('Invalid filter', [filter.toString()])
		}
	}
	return filters as Filter<Key>[]
}

export const parseAndValidateQueryParameters = <Key extends string>(
	query: {
		sorts?: string | string[]
		filters?: string | string[]
		size?: number
		after?: string
		before?: string
	},
	options: {
		defaultSort: Sort<Key>
		defaultPaginationSize: number
		columnMapping: ColumnMapping<Key>
	}
): {
	pagination: Pagination
	filters: Filter<Key>[]
	sorts: Sort<Key>[]
} => {
	const filters = parseFilters(query.filters ?? [])
	const sorts = query.sorts ? parseSorts(query.sorts) : [options.defaultSort]
	return {
		pagination: Pagination.take(query.size ?? options.defaultPaginationSize, query.after),
		filters: validateFilters(filters, options.columnMapping),
		sorts: validateSorts(sorts, options.columnMapping)
	}
}

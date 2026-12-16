import type { Sort } from '@package/query-params'
import { QueryStringParameterValidationError } from '@package/query-params-serializer'
import type { ColumnMapping } from './types'

export const isMappedColumn = <Key extends string>(
	sort: Sort,
	columnAliases: ColumnMapping<Key>
): sort is Sort<Key> => {
	return sort.path in columnAliases
}

export const validateSort = <Key extends string>(sort: Sort, columnMapping: ColumnMapping<Key>): Sort<Key> => {
	if (!isMappedColumn(sort, columnMapping)) {
		throw new QueryStringParameterValidationError('Invalid sort', [sort.toString()])
	}
	return sort as Sort<Key>
}

export const validateSorts = <Key extends string>(sorts: Sort[], columnMapping: ColumnMapping<Key>): Sort<Key>[] => {
	const invalidSorts = sorts.filter((sort) => !isMappedColumn(sort, columnMapping))
	if (invalidSorts.length) {
		throw new QueryStringParameterValidationError(
			'Invalid sort',
			invalidSorts.map((sort) => sort.toString())
		)
	}
	return sorts as Sort<Key>[]
}

import { describe, expect, test } from 'bun:test'
import { ComparisonFilter, LogicalFilter } from '@package/query-params'
import { QueryStringParameterValidationError } from '../query-string/errors'
import { parseFilters, parseLogicalFilterParameters } from './parse'
import { encodeFilterValue as v } from './value-encoding'

test('parseLogicalFilterParameters() splits the top level filters', () => {
	expect(parseLogicalFilterParameters('equal(a,a),or(equal(b,b),equal(c,c))')).toStrictEqual([
		'equal(a,a)',
		'or(equal(b,b),equal(c,c))'
	])
})

describe('parseFilters()', () => {
	test.each([
		[`equal(status,${v('active')})`, ComparisonFilter.equal('status', 'active')],
		[`in(id,${v('1')},${v('2')})`, ComparisonFilter.in('id', ['1', '2'])],
		['null(date)', ComparisonFilter.null('date')],
		['equal(id,)', ComparisonFilter.equal('id', '')],
		[`equal(a,${v('va,l')})`, ComparisonFilter.equal('a', 'va,l')]
	])('parses %p', (queryStringParameter, filter) => {
		expect(parseFilters(queryStringParameter)).toStrictEqual([filter])
	})

	test('parses nested logical filters', () => {
		expect(parseFilters(`and(equal(a,${v('a')}),or(equal(b,${v('b')}),in(c,${v('c')},${v('c')})))`)).toStrictEqual([
			LogicalFilter.and([
				ComparisonFilter.equal('a', 'a'),
				LogicalFilter.or([ComparisonFilter.equal('b', 'b'), ComparisonFilter.in('c', ['c', 'c'])])
			])
		])
	})

	test('parses every filter of a repeated query string parameter', () => {
		expect(parseFilters([`equal(a,${v('a')})`, 'null(b)'])).toStrictEqual([
			ComparisonFilter.equal('a', 'a'),
			ComparisonFilter.null('b')
		])
	})

	test.each([
		['a malformed filter', 'equal', 'Malformed filter', ['equal']],
		['an unknown operator', 'unknown(a,b)', 'Invalid filter', ['unknown is not a valid filter operator']],
		['a logical filter without filters', 'or()', 'Can not extract parameters', ['or()']],
		['a filter without path', `equal(,${v('a')})`, 'Can not extract filter path', [`equal(,${v('a')})`]],
		['a value filter without value', 'equal(a)', 'Can not extract filter value', ['equal(a)']],
		[
			'a logical filter with unbalanced parentheses',
			`or(equal(a,${v('a')})`,
			'Malformed filter',
			[`equal(a,${v('a')}`]
		],
		[
			'a logical filter cut by a raw parenthesis in a value',
			'or(equal(a,x)y),null(b))',
			'Malformed filter',
			['equal(a,x)y),null(b)']
		],
		['a value that is not base64url', 'equal(a,YQ==)', 'Can not decode filter value', ['equal(a,YQ==)']],
		[
			'an array value that is not base64url',
			`in(a,${v('b')},YQ==)`,
			'Can not decode filter value',
			[`in(a,${v('b')},YQ==)`]
		],
		[
			'a value that is not UTF-8 text',
			`equal(a,${Buffer.from([0xff]).toString('base64url')})`,
			'Can not decode filter value',
			[`equal(a,${Buffer.from([0xff]).toString('base64url')})`]
		],
		[
			'a value filter with several values',
			`equal(a,${v('b')},${v('c')})`,
			'A value filter takes one value',
			[`equal(a,${v('b')},${v('c')})`]
		],
		['a null filter with a value', `null(a,${v('b')})`, 'A null filter takes no value', [`null(a,${v('b')})`]]
	])('rejects %s', (_case, queryStringParameter, message, errors) => {
		expect(() => parseFilters(queryStringParameter)).toThrow(
			expect.objectContaining({ constructor: QueryStringParameterValidationError, message, errors })
		)
	})
})

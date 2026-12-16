import { expect, test } from 'bun:test'
import { isSort } from './guards'
import { SORT_DIRECTIONS, Sort } from './sort'

test.each(SORT_DIRECTIONS)('accepts a Sort instance with the %p direction', (direction) => {
	expect(isSort(new Sort(direction, 'key'))).toBe(true)
})

test('accepts an object with a direction and a path', () => {
	expect(isSort({ direction: 'asc', path: 'key' })).toBe(true)
})

test.each([[null], ['asc:key'], [{ direction: 'up', path: 'key' }], [{ direction: 'asc' }]])('rejects %p', (value) => {
	expect(isSort(value)).toBe(false)
})

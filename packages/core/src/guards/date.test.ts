import { expect, test } from 'bun:test'
import { isDate } from './date'

test('returns true for a date', () => {
	expect(isDate(new Date())).toBe(true)
})

test.each([undefined, null, false, '123', 123, { k: 'v' }])('returns false for %p', (value) => {
	expect(isDate(value)).toBe(false)
})

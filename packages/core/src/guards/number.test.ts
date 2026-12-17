import { expect, test } from 'bun:test'
import { isNumber } from './number'

test.each([-1, 0, 1, 1.23])('returns true for %p', (value) => {
	expect(isNumber(value)).toBe(true)
})

test.each([undefined, null, false, '123', NaN])('returns false for %p', (value) => {
	expect(isNumber(value)).toBe(false)
})

import { expect, test } from 'bun:test'
import { AssertionError } from 'node:assert'
import { assertArray, isArray } from './array'

test('should return true', () => {
	expect(isArray([])).toBe(true)
})

test.each([undefined, null, false, '123', 123, { k: 'v' }])('should return false', (value) => {
	expect(isArray(value)).toBe(false)
})

test('assertArray returns the array', () => {
	const value = [1]
	expect(assertArray(value)).toBe(value)
})

test('assertArray throws when the value is not an array', () => {
	expect(() => assertArray('123')).toThrow(
		expect.objectContaining({ constructor: AssertionError, message: 'Value should be an array', actual: '123' })
	)
})

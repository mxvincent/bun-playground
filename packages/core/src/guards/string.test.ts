import { expect, test } from 'bun:test'
import { AssertionError } from 'node:assert'
import { assertString, isString } from './string'

test.each(['string', '', '123'])('returns true for %p', (value) => {
	expect(isString(value)).toBe(true)
})

test.each([undefined, null, false, 123, new Date(), {}])('returns false for %p', (value) => {
	expect(isString(value)).toBe(false)
})

test('assertString returns the string', () => {
	expect(assertString('value')).toBe('value')
})

test('assertString throws when the value is not a string', () => {
	expect(() => assertString(123)).toThrow(
		expect.objectContaining({ constructor: AssertionError, message: 'Value should be a string', actual: 123 })
	)
})

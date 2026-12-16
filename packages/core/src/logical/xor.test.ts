import { describe, expect, test } from 'bun:test'
import { xor } from './xor'

describe('xor', () => {
	test('returns true when first argument is true and second is false', () => {
		expect(xor(true, false)).toBe(true)
	})

	test('returns true when first argument is false and second is true', () => {
		expect(xor(false, true)).toBe(true)
	})

	test('returns false when first argument is true and second is true', () => {
		expect(xor(true, true)).toBe(false)
	})

	test('returns false when first argument is false and second is false', () => {
		expect(xor(false, false)).toBe(false)
	})
})

import { describe, expect, test } from 'bun:test'
import { Type } from 'typebox'
import { Nullable, StringEnum } from './unsafe'

describe('Nullable()', () => {
	test('makes the schema nullable', () => {
		expect(Nullable(Type.String())).toMatchObject({ nullable: true, type: 'string' })
	})

	test('keeps the default value of the base schema', () => {
		expect(Nullable(Type.String({ default: 'value' }))).toMatchObject({ default: 'value', nullable: true })
	})

	test('sets the given default value', () => {
		expect(Nullable(Type.String(), { default: null })).toMatchObject({ default: null, nullable: true })
	})
})

describe('StringEnum()', () => {
	test('creates a string enum', () => {
		expect(StringEnum(['alice', 'bob'])).toMatchObject({ enum: ['alice', 'bob'], type: 'string' })
	})

	test('sets the given default value', () => {
		expect(StringEnum(['alice', 'bob'], { default: 'alice' })).toMatchObject({ default: 'alice' })
	})
})

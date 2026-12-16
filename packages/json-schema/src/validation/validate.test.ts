import { describe, expect, expectTypeOf, test } from 'bun:test'
import { JWTConfigSchema } from '@package/core'
import {
	createValidationFunction,
	getValidationFunction,
	JsonSchemaValidationError,
	Schema,
	Type,
	validate
} from '../index'

describe('validate()', () => {
	test('returns a valid value', () => {
		expect(validate(Type.String(), 'value')).toBe('value')
	})

	test.each([0, NaN, {}, null, undefined, true])('throws a JsonSchemaValidationError for %p', (value) => {
		expect(() => validate(Type.String(), value)).toThrow(
			expect.objectContaining({
				constructor: JsonSchemaValidationError,
				message: 'JSON schema validation failed',
				payload: value,
				errors: [expect.objectContaining({ keyword: 'type' })]
			})
		)
	})

	test('attaches the ajv errors and the payload to the error', () => {
		const payload = { name: 1 }
		expect(() => validate(Type.Object({ name: Type.String() }), payload)).toThrow(
			expect.objectContaining({
				constructor: JsonSchemaValidationError,
				message: 'JSON schema validation failed',
				payload: payload,
				errors: [expect.objectContaining({ keyword: 'type', instancePath: '/name' })]
			})
		)
	})

	test('applies the default values', () => {
		expect(validate(Type.Object({ name: Type.String({ default: 'default' }) }), {})).toStrictEqual({
			name: 'default'
		})
	})

	test('removes the additional properties', () => {
		const schema = Type.Object({ name: Type.String() }, { additionalProperties: false })
		expect(validate(schema, { name: 'value', other: 1 })).toStrictEqual({ name: 'value' })
	})

	test('does not coerce types by default', () => {
		expect(() => validate(Type.Number(), '123')).toThrow(
			expect.objectContaining({
				constructor: JsonSchemaValidationError,
				message: 'JSON schema validation failed',
				payload: '123',
				errors: [expect.objectContaining({ keyword: 'type' })]
			})
		)
	})

	test('coerces types when coerce is enabled', () => {
		expect(validate(Type.Number(), '123', { coerce: true })).toBe(123)
	})
})

describe('Schema.Nullable()', () => {
	const schema = Schema.Nullable(Type.String())

	test.each(['value', null])('accepts %p', (value) => {
		expect(validate(schema, value)).toBe(value)
	})

	test('rejects another type', () => {
		expect(() => validate(schema, 123)).toThrow(
			expect.objectContaining({
				constructor: JsonSchemaValidationError,
				message: 'JSON schema validation failed',
				payload: 123,
				errors: [expect.objectContaining({ keyword: 'type', params: { type: 'string' } })]
			})
		)
	})
})

describe('Schema.DateTime()', () => {
	test('accepts an ISO 8601 date time', () => {
		expect(validate(Schema.DateTime(), '2026-01-01T00:00:00Z')).toBe('2026-01-01T00:00:00Z')
	})

	test('rejects a date without time', () => {
		expect(() => validate(Schema.DateTime(), '2026-01-01')).toThrow(
			expect.objectContaining({
				constructor: JsonSchemaValidationError,
				message: 'JSON schema validation failed',
				payload: '2026-01-01',
				errors: [expect.objectContaining({ keyword: 'format', params: { format: 'iso-date-time' } })]
			})
		)
	})
})

describe('Schema.UUID()', () => {
	test('accepts a UUID', () => {
		const uuid = '0195f7b2-1c2d-7e3f-8a4b-5c6d7e8f9a0b'
		expect(validate(Schema.UUID(), uuid)).toBe(uuid)
	})

	test('rejects another string', () => {
		expect(() => validate(Schema.UUID(), 'not-a-uuid')).toThrow(
			expect.objectContaining({
				constructor: JsonSchemaValidationError,
				message: 'JSON schema validation failed',
				payload: 'not-a-uuid',
				errors: [expect.objectContaining({ keyword: 'format', params: { format: 'uuid' } })]
			})
		)
	})
})

describe('getValidationFunction()', () => {
	test('reuses the validator of a schema', () => {
		const schema = Type.String()
		expect(getValidationFunction(schema, { coerce: false })).toBe(getValidationFunction(schema, { coerce: false }))
	})

	test('builds one validator per coerce option', () => {
		const schema = Type.String()
		expect(getValidationFunction(schema, { coerce: true })).not.toBe(getValidationFunction(schema, { coerce: false }))
	})
})

test('createValidationFunction() types the payload with the static type of the schema', () => {
	const validateName = createValidationFunction(Type.Object({ name: Type.String() }), { coerce: false })
	expectTypeOf(validateName).returns.toEqualTypeOf<{ name: string }>()
})

describe('validate() with JWTConfigSchema', () => {
	const audience = 'https://api.example.com'
	const issuer = 'https://auth.example.com'
	const jwksUri = 'https://auth.example.com/jwks'

	test.each<{ description: string; config: Record<string, unknown> }>([
		{ description: 'symmetric', config: { algorithm: 'HS256', secret: 'secret', audience, issuer } },
		{ description: 'asymmetric', config: { algorithm: 'RS256', jwksUri, audience, issuer } }
	])('accepts a $description configuration and keeps its properties', ({ config }) => {
		expect<unknown>(validate(JWTConfigSchema, structuredClone(config))).toStrictEqual(config)
	})

	test.each<{ description: string; config: Record<string, unknown>; errors: unknown[] }>([
		{
			description: 'both a secret and a JWKS URI',
			config: { algorithm: 'HS256', secret: 'secret', jwksUri, audience, issuer },
			errors: [
				expect.objectContaining({ keyword: 'enum', schemaPath: '#/anyOf/0/properties/algorithm/enum' }),
				expect.objectContaining({ keyword: 'not', schemaPath: '#/anyOf/0/properties/secret/not' }),
				expect.objectContaining({ keyword: 'not', schemaPath: '#/anyOf/1/properties/jwksUri/not' }),
				expect.objectContaining({ keyword: 'anyOf', schemaPath: '#/anyOf' })
			]
		},
		{
			description: 'a secret with an asymmetric algorithm',
			config: { algorithm: 'RS256', secret: 'secret', audience, issuer },
			errors: [
				expect.objectContaining({ keyword: 'required', params: { missingProperty: 'jwksUri' } }),
				expect.objectContaining({ keyword: 'not', schemaPath: '#/anyOf/0/properties/secret/not' }),
				expect.objectContaining({ keyword: 'enum', schemaPath: '#/anyOf/1/properties/algorithm/enum' }),
				expect.objectContaining({ keyword: 'anyOf', schemaPath: '#/anyOf' })
			]
		},
		{
			description: 'a JWKS URI with a symmetric algorithm',
			config: { algorithm: 'HS256', jwksUri, audience, issuer },
			errors: [
				expect.objectContaining({ keyword: 'enum', schemaPath: '#/anyOf/0/properties/algorithm/enum' }),
				expect.objectContaining({ keyword: 'required', params: { missingProperty: 'secret' } }),
				expect.objectContaining({ keyword: 'not', schemaPath: '#/anyOf/1/properties/jwksUri/not' }),
				expect.objectContaining({ keyword: 'anyOf', schemaPath: '#/anyOf' })
			]
		},
		{
			description: 'no algorithm',
			config: { secret: 'secret', audience, issuer },
			errors: [
				expect.objectContaining({ keyword: 'required', params: { missingProperty: 'algorithm' } }),
				expect.objectContaining({ keyword: 'required', params: { missingProperty: 'jwksUri' } }),
				expect.objectContaining({ keyword: 'not', schemaPath: '#/anyOf/0/properties/secret/not' }),
				expect.objectContaining({ keyword: 'required', params: { missingProperty: 'algorithm' } }),
				expect.objectContaining({ keyword: 'anyOf', schemaPath: '#/anyOf' })
			]
		}
	])('rejects a configuration with $description', ({ config, errors }) => {
		expect(() => validate(JWTConfigSchema, config)).toThrow(
			expect.objectContaining({
				constructor: JsonSchemaValidationError,
				message: 'JSON schema validation failed',
				payload: config,
				errors
			})
		)
	})
})

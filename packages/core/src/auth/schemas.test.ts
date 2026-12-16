import { describe, expect, test } from 'bun:test'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { ASYMMETRIC_ALGORITHMS, JWTConfigSchema, SYMMETRIC_ALGORITHMS } from './schemas'

test('ASYMMETRIC_ALGORITHMS lists the RSA, ECDSA and RSA-PSS algorithms', () => {
	expect<string[]>(ASYMMETRIC_ALGORITHMS).toStrictEqual([
		'RS256',
		'RS384',
		'RS512',
		'ES256',
		'ES384',
		'ES512',
		'PS256',
		'PS384',
		'PS512'
	])
})

test('SYMMETRIC_ALGORITHMS lists the HMAC algorithms', () => {
	expect<string[]>(SYMMETRIC_ALGORITHMS).toStrictEqual(['HS256', 'HS384', 'HS512'])
})

describe('JWTConfigSchema', () => {
	// the options of the `@package/json-schema` validator, which removes the additional properties
	const ajv = addFormats(new Ajv({ allErrors: true, removeAdditional: true, useDefaults: true, strict: false }))
	const validate = ajv.compile(JWTConfigSchema)
	const audience = 'https://api.example.com'
	const issuer = 'https://auth.example.com'

	test.each<{ description: string; config: Record<string, unknown> }>([
		{ description: 'symmetric', config: { algorithm: 'HS256', secret: 'secret', audience, issuer } },
		{
			description: 'asymmetric',
			config: { algorithm: 'RS256', jwksUri: 'https://auth.example.com/jwks', audience, issuer }
		}
	])('accepts a $description configuration and keeps its properties', ({ config }) => {
		const payload = structuredClone(config)
		expect({ valid: validate(payload), payload }).toStrictEqual({ valid: true, payload: config })
	})

	test.each<{ description: string; config: Record<string, unknown> }>([
		{
			description: 'both a secret and a JWKS URI',
			config: { algorithm: 'HS256', secret: 'secret', jwksUri: 'https://auth.example.com/jwks', audience, issuer }
		},
		{
			description: 'a secret with an asymmetric algorithm',
			config: { algorithm: 'RS256', secret: 'secret', audience, issuer }
		},
		{
			description: 'a JWKS URI with a symmetric algorithm',
			config: { algorithm: 'HS256', jwksUri: 'https://auth.example.com/jwks', audience, issuer }
		}
	])('rejects a configuration with $description', ({ config }) => {
		expect(validate(config)).toBe(false)
	})
})

import { type Static, Type } from 'typebox'
import { JWTAlgorithm, JWTAsymmetricAlgorithm, JWTSymmetricAlgorithm } from './types'

const commonProperties = {
	audience: Type.String({ format: 'uri' }),
	issuer: Type.String({ format: 'uri' })
} as const

export const AsymmetricJWTConfigSchema = Type.Object(
	{
		algorithm: Type.Enum(JWTAsymmetricAlgorithm, {
			default: JWTAlgorithm.RS256
		}),
		jwksUri: Type.String({ format: 'uri' }),
		secret: Type.Optional(Type.Never()),
		...commonProperties
	},
	{
		additionalProperties: false,
		description: 'JWT config with asymmetric key.'
	}
)
export type AsymmetricJWTConfig = Static<typeof AsymmetricJWTConfigSchema>

export const SymmetricJWTConfigSchema = Type.Object(
	{
		algorithm: Type.Enum(JWTSymmetricAlgorithm, {
			default: JWTAlgorithm.HS256
		}),
		jwksUri: Type.Optional(Type.Never()),
		secret: Type.String(),
		...commonProperties
	},
	{
		additionalProperties: false,
		description: 'JWT config with symmetric key.'
	}
)
export type SymmetricJWTConfig = Static<typeof SymmetricJWTConfigSchema>

/**
 * Each branch declares the key of the other one as forbidden: with `removeAdditional`, ajv would
 * otherwise strip `secret` (or `jwksUri`) from the payload while it tries the first branch.
 */
export const JWTConfigSchema = Type.Union([AsymmetricJWTConfigSchema, SymmetricJWTConfigSchema])
export type JWTConfig = Static<typeof JWTConfigSchema>

export const ASYMMETRIC_ALGORITHMS = Object.values(JWTAsymmetricAlgorithm)
export const SYMMETRIC_ALGORITHMS = Object.values(JWTSymmetricAlgorithm)

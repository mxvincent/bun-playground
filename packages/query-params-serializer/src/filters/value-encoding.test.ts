import { expect, it } from 'bun:test'
import { decodeFilterValue, encodeFilterValue } from './value-encoding'

it('encodes a value with the base64url alphabet only', () => {
	expect(encodeFilterValue('a,b (c)/d+e?=é')).toMatch(/^[A-Za-z0-9_-]+$/)
})

it.each(['', 'a', 'a,b (c)%2C', 'é 🙂'])('decodes back the encoded value %p', (value) => {
	expect(decodeFilterValue(encodeFilterValue(value))).toBe(value)
})

it.each([
	['a character outside the base64url alphabet', 'YQ==', { message: 'Filter value is not base64url: YQ==' }],
	['a non canonical encoding', 'YR', { message: 'Filter value is not base64url: YR' }],
	['an impossible length', 'Y', { message: 'Filter value is not base64url: Y' }],
	// The message of the UTF-8 decoder changes with the Bun version; its code does not
	['bytes that are not UTF-8', Buffer.from([0xff]).toString('base64url'), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' }]
])('rejects %s', (_case, encoded, error) => {
	expect(() => decodeFilterValue(encoded)).toThrow(expect.objectContaining({ constructor: TypeError, ...error }))
})

import { expect, test } from 'bun:test'
import { isPinoLogLevel, LogLevel } from './types'

test.each(Object.values(LogLevel))('accepts the %p log level', (level) => {
	expect(isPinoLogLevel(level)).toBe(true)
})

test('rejects another value', () => {
	expect(isPinoLogLevel('verbose')).toBe(false)
})

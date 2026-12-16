import { afterEach, expect, test } from 'bun:test'
import { AssertionError } from 'node:assert'
import { TelemetryConfigKey } from './enums'
import { getConfigValue } from './values'

// The tests set or clear every key, so the ambient environment never leaks into them
const KEYS = Object.values(TelemetryConfigKey)
const initialValues = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]))

afterEach(() => {
	for (const key of KEYS) {
		if (initialValues[key] === undefined) {
			delete process.env[key]
		} else {
			process.env[key] = initialValues[key]
		}
	}
})

test('reads the value from the environment', () => {
	process.env[TelemetryConfigKey.SERVICE_NAME] = 'account'
	expect(getConfigValue(TelemetryConfigKey.SERVICE_NAME)).toBe('account')
})

test('falls back to the default value', () => {
	// The container detector defaults to "false" whatever NODE_ENV is
	delete process.env[TelemetryConfigKey.DETECTOR_CONTAINER]
	expect(getConfigValue(TelemetryConfigKey.DETECTOR_CONTAINER)).toBe('false')
})

test('throws when a value without default is missing', () => {
	delete process.env[TelemetryConfigKey.SERVICE_NAME]
	expect(() => getConfigValue(TelemetryConfigKey.SERVICE_NAME)).toThrow(
		expect.objectContaining({
			constructor: AssertionError,
			message: 'Environment variable is missing: TELEMETRY_SERVICE_NAME'
		})
	)
})

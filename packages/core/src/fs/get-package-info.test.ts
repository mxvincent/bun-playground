import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { getPackageInfo } from './get-package-info'

test('reads the name, version and description of the package.json', () => {
	const packageInfo = getPackageInfo({ packageJsonFilePath: resolve(import.meta.dir, '../../package.json') })
	expect(packageInfo).toEqual({ name: '@package/core', version: expect.any(String), description: undefined })
})

test('returns the default values when the package.json does not exist', () => {
	const packageInfo = getPackageInfo({
		packageJsonFilePath: '/does-not-exist/package.json',
		defaultValues: { name: 'fallback', description: 'Fallback package' }
	})
	expect(packageInfo).toEqual({ name: 'fallback', version: 'unknown', description: 'Fallback package' })
})

test('throws when the package.json is not valid JSON', () => {
	expect(() => getPackageInfo({ packageJsonFilePath: import.meta.path })).toThrow(
		expect.objectContaining({ constructor: SyntaxError })
	)
})

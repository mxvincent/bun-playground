import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { FileNotReadableError } from '../errors/file-not-readable'
import { InvalidJsonFileError } from '../errors/invalid-json-file'
import { readJsonFileSync } from './read-json-file'

test('parses the file content', () => {
	const packageJson = readJsonFileSync<{ name: string }>(resolve(import.meta.dir, '../../package.json'))
	expect(packageJson.name).toBe('@package/core')
})

test('throws when the file does not exist', () => {
	expect(() => readJsonFileSync('/does-not-exist.json')).toThrow(
		expect.objectContaining({
			constructor: FileNotReadableError,
			path: '/does-not-exist.json',
			message: 'File does not exists or is not readable (path=/does-not-exist.json)',
			cause: expect.objectContaining({ code: 'ENOENT' })
		})
	)
})

test('throws when the path is a directory', () => {
	expect(() => readJsonFileSync(import.meta.dir)).toThrow(
		expect.objectContaining({
			constructor: FileNotReadableError,
			path: import.meta.dir,
			message: `File does not exists or is not readable (path=${import.meta.dir})`,
			cause: expect.objectContaining({ code: 'EISDIR' })
		})
	)
})

test('throws when the file content is not valid JSON', () => {
	expect(() => readJsonFileSync(import.meta.path)).toThrow(
		expect.objectContaining({
			constructor: InvalidJsonFileError,
			path: import.meta.path,
			message: `File does not hold valid JSON (path=${import.meta.path})`,
			cause: expect.objectContaining({ constructor: SyntaxError })
		})
	)
})

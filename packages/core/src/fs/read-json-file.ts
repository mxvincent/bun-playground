import fs from 'node:fs'
import { resolve } from 'node:path'
import { FileNotReadableError } from '../errors/file-not-readable'
import { InvalidJsonFileError } from '../errors/invalid-json-file'
import type { JsonArray, JsonObject } from '../json/types'
import { isReadableFileSync } from './is-readable-file'

const readFileContentSync = (path: string): string => {
	if (!isReadableFileSync(path)) {
		throw new FileNotReadableError(path)
	}
	try {
		return fs.readFileSync(path).toString('utf-8')
	} catch {
		// `accessSync` accepts a directory, which `readFileSync` then rejects
		throw new FileNotReadableError(path)
	}
}

/**
 * Read a file and parse its content as JSON synchronously
 */
export const readJsonFileSync = <T = JsonObject | JsonArray>(path: string): T => {
	const fullPath = resolve(path)
	const fileContent = readFileContentSync(fullPath)
	try {
		return JSON.parse(fileContent)
	} catch (error) {
		throw new InvalidJsonFileError(fullPath, error)
	}
}

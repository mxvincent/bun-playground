import fs from 'node:fs'
import { resolve } from 'node:path'
import { FileNotReadableError } from '../errors/file-not-readable'
import { InvalidJsonFileError } from '../errors/invalid-json-file'
import type { JsonArray, JsonObject } from '../json/types'

const readFileContentSync = (path: string): string => {
	try {
		return fs.readFileSync(path).toString('utf-8')
	} catch (error) {
		throw new FileNotReadableError(path, error)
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

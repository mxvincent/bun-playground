import { BaseError } from '@package/errors'

/**
 * A file does not hold valid JSON
 */
export class InvalidJsonFileError extends BaseError {
	code = 'INVALID_JSON_FILE'
	readonly path: string

	constructor(path: string, cause: unknown) {
		super(`File does not hold valid JSON (path=${path})`, { cause })
		this.path = path
	}

	override toJSON() {
		return { ...super.toJSON(), path: this.path }
	}
}

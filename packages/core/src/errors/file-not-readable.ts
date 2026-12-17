import { BaseError } from '@package/errors'

/**
 * A file does not exist or the process cannot read it
 */
export class FileNotReadableError extends BaseError {
	code = 'FILE_NOT_READABLE'
	readonly path: string

	/**
	 * @param cause - the error of the failed read, which holds the system error code (`ENOENT`, `EISDIR`, …)
	 */
	constructor(path: string, cause?: unknown) {
		super(`File does not exists or is not readable (path=${path})`, { cause })
		this.path = path
	}

	override toJSON() {
		return { ...super.toJSON(), path: this.path }
	}
}

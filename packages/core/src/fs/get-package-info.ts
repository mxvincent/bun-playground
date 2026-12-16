import { FileNotReadableError } from '../errors/file-not-readable'
import { readJsonFileSync } from './read-json-file'

export interface PackageMetadata {
	name: string
	version: string
	description?: string
}

export type GetPackageInfoOptions = {
	packageJsonFilePath?: string
	defaultValues?: Partial<PackageMetadata>
}

const buildResult = (values: Partial<PackageMetadata>): PackageMetadata => ({
	name: values.name ?? 'unknown',
	version: values.version ?? 'unknown',
	description: values.description
})

/**
 * Read the name, version and description of a package from its `package.json`. Fall back to
 * `defaultValues` when the file does not exist or is not readable; any other error is thrown.
 */
export const getPackageInfo = (options: GetPackageInfoOptions): PackageMetadata => {
	try {
		const packageJson = readJsonFileSync<PackageMetadata>(options.packageJsonFilePath ?? 'package.json')
		return buildResult(packageJson)
	} catch (error) {
		if (error instanceof FileNotReadableError) {
			return buildResult(options.defaultValues ?? {})
		}
		throw error
	}
}

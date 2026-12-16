import { FileNotReadableError } from '../errors/file-not-readable'
import { readJsonFileSync } from './read-json-file'

export interface PackageInfo {
	name: string
	version: string
	description?: string
}

export type GetPackageInfoOptions = {
	packageJsonFilePath?: string
	defaultValues?: Partial<PackageInfo>
}

const buildResult = (values: Partial<PackageInfo>): PackageInfo => ({
	name: values.name ?? 'unknown',
	version: values.version ?? 'unknown',
	description: values.description
})

/**
 * Read the name, version and description of a package from its `package.json`. Fall back to
 * `defaultValues` when the file does not exist or is not readable; any other error is thrown.
 */
export const getPackageInfo = (options: GetPackageInfoOptions): PackageInfo => {
	try {
		const packageJson = readJsonFileSync<PackageInfo>(options.packageJsonFilePath ?? 'package.json')
		return buildResult(packageJson)
	} catch (error) {
		if (error instanceof FileNotReadableError) {
			return buildResult(options.defaultValues ?? {})
		}
		throw error
	}
}

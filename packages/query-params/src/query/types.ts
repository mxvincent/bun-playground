/**
 * Unwrap array item type
 */
type UnwrapArray<T> = T extends (infer U)[] ? U : T

/**
 * Control recursion depth
 *
 * [never, 0, 1] => allows up to 2 levels of recursion
 * [never, 0, 1, 2, 3] => allows up to 4 levels of recursion
 */
type Prev = [never, 0, 1]

/**
 * Union of the dot-separated paths of a nested object, such as `'name' | 'address' | 'address.city'`.
 *
 * It types the paths a query can target: the `T` of `FindQueryParameters<T>` and `PageQueryParameters<T>`,
 * which is also the `T` of their `Sort<T>` and `Filter<T>`.
 */
export type PathOf<T, D extends number = 1> = [D] extends [never]
	? never
	: T extends object
		? {
				[K in keyof T]-?: K extends string | number ? `${K}` | `${K}.${PathOf<UnwrapArray<T[K]>, Prev[D]>}` : never
			}[keyof T]
		: never

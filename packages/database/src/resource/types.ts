import type { ObjectLiteral } from '@package/core'

export interface Resource {
	id: string
	createdAt: Date
}

export interface Editable {
	updatedAt: Date
}

export interface Deletable {
	deletedAt: Date | null
}

export type Factory<TResult extends ObjectLiteral, TValues = Partial<TResult>> = (values?: TValues) => TResult

import { expect, test } from 'bun:test'
import { ResourceSchema, Type } from '../index'

test('adds id, createdAt and updatedAt to the given properties', () => {
	const schema = ResourceSchema({ name: Type.String() })
	expect(Object.keys(schema.properties)).toStrictEqual(['id', 'createdAt', 'updatedAt', 'name'])
})

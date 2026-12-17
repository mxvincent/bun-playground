import { expect, test } from 'bun:test'
import { Sort } from '@package/query-params'
import { serializeSorts } from './serialize'

test('serializes the direction and the path of each sort', () => {
	expect(serializeSorts([Sort.desc('createdAt'), Sort.asc('id')])).toStrictEqual(['desc(createdAt)', 'asc(id)'])
})

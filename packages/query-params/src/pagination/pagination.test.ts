import { expect, test } from 'bun:test'
import { Pagination } from './pagination'

test('uses the given page size', () => {
	expect(Pagination.take(20).size).toBe(20)
})

test.each([500, Infinity])('clamps the page size %p to MAX_PAGE_SIZE', (size) => {
	expect(Pagination.take(size).size).toBe(Pagination.MAX_PAGE_SIZE)
})

test.each([0, -5])('clamps the page size %p to 1', (size) => {
	expect(Pagination.take(size).size).toBe(1)
})

test('falls back to DEFAULT_PAGE_SIZE for NaN', () => {
	expect(Pagination.take(NaN).size).toBe(Pagination.DEFAULT_PAGE_SIZE)
})

test('floors a decimal page size', () => {
	expect(Pagination.take(2.5).size).toBe(2)
})

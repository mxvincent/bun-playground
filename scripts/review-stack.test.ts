import { describe, expect, test } from 'bun:test'
import {
	type Action,
	type ChecksState,
	checksState,
	findPublishInputs,
	hashText,
	mapLine,
	type PublishInput,
	parseIssue,
	planReplay,
	type Result,
	type Thread
} from './review-stack'

describe('hashText()', () => {
	test('returns the FNV-1a hash of the text, in eight hexadecimal digits', () => {
		expect(hashText('')).toBe('811c9dc5')
		expect(hashText('a')).toBe('e40c292c')
	})

	test('hashes a character outside the basic plane by its code point', () => {
		expect(hashText('🤖')).not.toBe(hashText('?'))
	})
})

describe('checksState()', () => {
	const checks = (...buckets: string[]) => ({
		isOk: true,
		out: JSON.stringify(buckets.map((bucket) => ({ bucket }))),
		err: ''
	})

	test.each<{ result: Result; state: ChecksState; description: string }>([
		{ result: checks('pass', 'skipping'), state: 'green', description: 'passed and skipped checks' },
		{ result: checks('pass', 'fail'), state: 'red', description: 'a failed check' },
		{ result: checks('pass', 'cancel'), state: 'red', description: 'a cancelled check' },
		{ result: checks('pass', 'pending'), state: 'pending', description: 'a pending check' },
		{ result: checks(), state: 'none', description: 'an empty list' },
		{
			result: { isOk: false, out: '', err: "no checks reported on the '510-foo' branch" },
			state: 'none',
			description: 'no check reported on the head'
		},
		{ result: { isOk: false, out: '', err: 'HTTP 502' }, state: 'unknown', description: 'a failed `gh` call' }
	])('returns $state for $description', ({ result, state }) => {
		expect(checksState(result)).toBe(state)
	})
})

describe('parseIssue()', () => {
	test.each<{ body: string; issue: number | null; description: string }>([
		{ body: 'Closes #508\n\nWhy.', issue: 508, description: 'the keyword at the start' },
		{ body: 'Part of #12. closes #34', issue: 34, description: 'the keyword in lower case' },
		{ body: 'Part of #12', issue: null, description: 'no keyword' }
	])('returns the issue for $description', ({ body, issue }) => {
		expect(parseIssue(body)).toBe(issue)
	})
})

describe('mapLine()', () => {
	test.each<{ diff: string; line: number; expected: number | null; description: string }>([
		{ diff: '', line: 7, expected: 7, description: 'an unchanged file' },
		{ diff: '@@ -10,0 +11,2 @@', line: 10, expected: 10, description: 'a line before lines added after it' },
		{ diff: '@@ -10,0 +11,2 @@', line: 11, expected: 13, description: 'a line after two added lines' },
		{ diff: '@@ -5,2 +5,3 @@', line: 6, expected: null, description: 'a line of a replaced hunk' },
		{ diff: '@@ -5,2 +5,3 @@', line: 9, expected: 10, description: 'a line after a hunk that grew by one' },
		{ diff: '@@ -3 +2,0 @@\n@@ -8,2 +7,4 @@', line: 20, expected: 21, description: 'a line after two hunks' },
		{ diff: '@@ -3 +3 @@', line: 3, expected: null, description: 'a single replaced line, without counts' }
	])('maps $description', ({ diff, line, expected }) => {
		expect(mapLine(diff, line)).toBe(expected)
	})
})

const createThread = (overrides: Partial<Thread>): Thread => ({
	id: 'r1-1',
	round: 1,
	layer: 'a',
	target: 'a',
	file: 'x.ts',
	line: 3,
	sha: 'local-a1',
	index: 1,
	severity: 'blocker',
	body: 'blocker: bug',
	posts: [],
	resolved: null,
	...overrides
})

// A stack of two layers: a fix on the lower layer in round 1, a fix on the upper layer in round 2
const INPUT: PublishInput = {
	prefix: 'review/a',
	isNew: false,
	layers: [
		{ branch: 'a', pr: 10, issue: 1 },
		{ branch: 'b', pr: 11, issue: 2 }
	],
	remote: { a: 'old-a', b: 'old-b' },
	local: { a: null, b: null },
	rounds: [
		{ round: 1, heads: { a: 1, b: 1 } },
		{ round: 2, heads: { a: 2, b: 1 } }
	],
	threads: [
		createThread({
			posts: [{ round: 1, by: 'author', body: 'Fixed.', fix: { layer: 'a', index: 2 } }],
			resolved: { round: 2, by: 'reviewer' }
		}),
		createThread({
			id: 'r1-2',
			layer: 'b',
			target: 'a',
			severity: 'suggestion',
			body: 'suggestion: name',
			posts: [
				{ round: 1, by: 'author', body: 'Declined: reason.', fix: null },
				{ round: 2, by: 'reviewer', body: 'Still wrong.', fix: null },
				{ round: 2, by: 'author', body: 'Renamed.', fix: { layer: 'b', index: 2 } }
			],
			resolved: { round: 2, by: 'author' }
		})
	]
}
const COMMITS = { a: ['a1', 'a2'], b: ['b1', 'b2'] }

const describeAction = (action: Action): string => {
	switch (action.kind) {
		case 'push':
			return `push ${Object.values(action.heads).join(' ')}`
		case 'review':
			return `review ${action.layer} r${action.round} on ${action.commit}`
		case 'reply':
			return `reply ${action.thread}: ${action.body.replace(/\n/g, ' ')}`
		case 'resolve':
			return `resolve ${action.thread}`
	}
}

describe('planReplay()', () => {
	test('pushes the commits each round read, posts its reviews, pushes the fixes, then the answers', () => {
		expect(planReplay(INPUT, COMMITS).map(describeAction)).toEqual([
			'push a1 b1',
			'review a r1 on a1',
			'review b r1 on b1',
			'push a2 b1',
			'reply r1-1: Fixed.  Fixed in a2.',
			'reply r1-2: Declined: reason.',
			'resolve r1-1',
			'reply r1-2: Still wrong.',
			'push a2 b2',
			'reply r1-2: Renamed.  Fixed in b2.',
			'resolve r1-2'
		])
	})

	test('counts the findings of a review by severity, and names the layer of a fix that belongs elsewhere', () => {
		const reviews = planReplay(INPUT, COMMITS).filter((action) => action.kind === 'review')
		expect(
			reviews.map((review) => (review.kind === 'review' ? [review.body, review.comments[0]?.target] : []))
		).toEqual([
			['Review round 1: 1 blocker, 0 suggestions, 0 questions.', null],
			['Review round 1: 0 blockers, 1 suggestion, 0 questions.', 'a']
		])
	})

	test('pushes the final heads once when no round ran', () => {
		expect(planReplay({ ...INPUT, rounds: [], threads: [] }, COMMITS).map(describeAction)).toEqual(['push a2 b2'])
	})

	test('falls back on the last commit of a layer when an index is past its commits', () => {
		const input = { ...INPUT, rounds: [{ round: 1, heads: { a: 5, b: 1 } }], threads: [] }
		expect(planReplay(input, COMMITS).map(describeAction)).toEqual(['push a2 b1', 'push a2 b2'])
	})
})

describe('findPublishInputs()', () => {
	test('finds the publish input of a review-stack run in its output file', () => {
		expect(findPublishInputs({ summary: 'review-stack', result: { ready: true, publish: INPUT } })).toEqual([INPUT])
	})

	test('finds one publish input per stack of a deliver run', () => {
		const other = { ...INPUT, prefix: 'review/c' }
		const output = {
			result: [
				{ issues: [1, 2], result: { publish: INPUT } },
				{ issues: [3], result: { publish: other } }
			]
		}
		expect(findPublishInputs(output)).toEqual([INPUT, other])
	})

	test('finds nothing in the output of a run that stopped before Prepare', () => {
		expect(findPublishInputs({ result: { ready: false, handBack: ['No pull request found'] } })).toEqual([])
	})
})

import { describe, expect, test } from 'bun:test'
import {
	type AgentReport,
	formatReport,
	formatSummary,
	METRICS_MARKER,
	readAgent,
	summarize,
	type TranscriptLine,
	type Usage
} from './workflow-report'

const USAGE: Usage = {
	['input_tokens']: 10,
	['cache_creation_input_tokens']: 90,
	['cache_read_input_tokens']: 1000,
	['output_tokens']: 5
}

const assistant = (id: string, timestamp: string): TranscriptLine => ({
	type: 'assistant',
	timestamp,
	message: { id, usage: USAGE }
})

const createAgent = (overrides: Partial<AgentReport>): AgentReport => ({
	label: 'fix:r1',
	step: 'round 1 · Fix',
	turns: 1,
	newTokens: 100,
	cacheReadTokens: 1000,
	outputTokens: 5,
	start: '2026-12-16T14:00:00.000Z',
	end: '2026-12-16T14:00:30.000Z',
	...overrides
})

describe('readAgent()', () => {
	test('counts the usage of a message once when it is written once per content block', () => {
		const lines = [assistant('m1', '2026-12-16T14:00:01.000Z'), assistant('m1', '2026-12-16T14:00:01.000Z')]
		expect(readAgent(lines, 'fix:r1', 'Fix')).toMatchObject({
			turns: 1,
			newTokens: 100,
			cacheReadTokens: 1000,
			outputTokens: 5
		})
	})

	test('leaves the attachment lines out of the duration', () => {
		const lines: TranscriptLine[] = [
			{ type: 'attachment', timestamp: '2026-12-16T13:00:00.000Z' },
			{ type: 'user', timestamp: '2026-12-16T14:00:00.000Z' },
			assistant('m1', '2026-12-16T14:00:20.000Z')
		]
		expect(readAgent(lines, 'fix:r1', 'Fix')).toMatchObject({
			start: '2026-12-16T14:00:00.000Z',
			end: '2026-12-16T14:00:20.000Z'
		})
	})

	test('leaves out a line with the time of the session that started the run', () => {
		const lines: TranscriptLine[] = [
			{ type: 'attachment', timestamp: '2026-12-16T13:00:00.000Z' },
			{ type: 'user', timestamp: '2026-12-16T13:00:00.000Z' },
			{ type: 'user', timestamp: '2026-12-16T14:00:00.000Z' },
			assistant('m1', '2026-12-16T14:00:20.000Z')
		]
		expect(readAgent(lines, 'fix:r2', 'Round 2')).toMatchObject({
			start: '2026-12-16T14:00:00.000Z',
			end: '2026-12-16T14:00:20.000Z'
		})
	})

	test.each<{ label: string; step: string }>([
		{ label: 'review:r2:#451:1:fable', step: 'round 2 · Review' },
		{ label: 'submit-review:r3', step: 'round 3 · Review' },
		{ label: 'discover', step: 'Review' }
	])('names the step of `$label` $step', ({ label, step }) => {
		expect(readAgent([], label, 'Review').step).toBe(step)
	})

	test.each<{ label: string; step: string }>([
		{ label: 'review:r2:501-worktree-skill:1:fable', step: 'round 2 · Review' },
		{ label: 'verify:r1', step: 'round 1 · Verify' },
		{ label: 'fix:r3', step: 'round 3 · Fix' }
	])('names the step of `$label` in a round group $step', ({ label, step }) => {
		expect(readAgent([], label, 'Round 1').step).toBe(step)
	})

	test.each<{ label: string; step: string }>([
		{ label: 'discover', step: 'review-stack · discover' },
		{ label: 'fix:r2', step: 'round 2 · review-stack · fix' }
	])('names the step of `$label` in a nested workflow $step', ({ label, step }) => {
		expect(readAgent([], label, '▸ review-stack').step).toBe(step)
	})
})

describe('summarize()', () => {
	test('adds the agents of a step and measures its wall-clock duration', () => {
		const agents = [
			createAgent({ label: 'review:r1:#1:1:fable', step: 'round 1 · Review', end: '2026-12-16T14:00:40.000Z' }),
			createAgent({ label: 'review:r1:#2:1:fable', step: 'round 1 · Review', start: '2026-12-16T14:00:10.000Z' })
		]
		expect(summarize(agents)).toEqual([
			{
				step: 'round 1 · Review',
				agents: 2,
				turns: 2,
				newTokens: 200,
				cacheReadTokens: 2000,
				outputTokens: 10,
				start: '2026-12-16T14:00:00.000Z',
				end: '2026-12-16T14:00:40.000Z',
				seconds: 40
			}
		])
	})

	test('orders the steps by their start', () => {
		const agents = [
			createAgent({ step: 'round 1 · Fix', start: '2026-12-16T14:01:00.000Z', end: '2026-12-16T14:01:30.000Z' }),
			createAgent({ step: 'Discover' })
		]
		expect(summarize(agents).map((step) => step.step)).toEqual(['Discover', 'round 1 · Fix'])
	})
})

describe('formatReport()', () => {
	test('ends with the total of the run', () => {
		const steps = summarize([
			createAgent({ step: 'Discover', end: '2026-12-16T14:00:05.000Z' }),
			createAgent({ step: 'round 1 · Fix', start: '2026-12-16T14:00:05.000Z', end: '2026-12-16T14:01:00.000Z' })
		])
		expect(formatReport(steps).split('\n').at(-1)).toBe('| Total | 2 | 2 | 0k | 2k | 0k | 2k | 60 |')
	})
})

describe('formatSummary()', () => {
	const Result = {
		ready: true,
		handBack: [],
		prs: [1],
		rounds: [
			{
				round: 1,
				reviewed: [1],
				raised: 3,
				duplicates: 1,
				kept: { blocker: 1, suggestion: 1, question: 0 },
				moved: 0,
				threadsResolved: 0,
				threadsOpen: 0,
				fixed: [1]
			}
		]
	}

	test('gives the findings of each round', () => {
		expect(formatSummary(Result, [])).toContain('| 1 | #1 | 3 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | #1 |')
	})

	test('ends with the result and the steps as JSON, after the marker', () => {
		const steps = summarize([createAgent({})])
		const comment = formatSummary(Result, steps).split('\n').at(-1) ?? ''
		expect(JSON.parse(comment.slice(`<!-- ${METRICS_MARKER} `.length, -' -->'.length))).toEqual({ ...Result, steps })
	})
})

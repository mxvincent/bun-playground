/**
 * Reports the duration and the tokens of each step of a workflow run, such as `review-stack`.
 *
 * A workflow script cannot read the clock nor the usage of its agents, so the report is built after
 * the run, from its transcript directory: `journal.jsonl` and one `agent-<id>.jsonl` per agent.
 *
 * With the output file of the run, it also reports the findings of each round of `review-stack`, and
 * prints the summary that the local agent posts on each pull request of the stack: the findings, the
 * time and the tokens, and the same data as JSON in an HTML comment, to compute metrics across runs.
 *
 * Usage: `bun scripts/workflow-report.ts <transcript directory> [<output file of the run>]`
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The usage of a message, keyed by the field names of the transcript, which are snake_case. */
export type Usage = Partial<Record<UsageField, number>>

type UsageField = 'input_tokens' | 'cache_creation_input_tokens' | 'cache_read_input_tokens' | 'output_tokens'

export type TranscriptLine = {
	type?: string
	timestamp?: string
	message?: { id?: string; usage?: Usage }
}

export type AgentReport = {
	label: string
	step: string
	turns: number
	newTokens: number
	cacheReadTokens: number
	outputTokens: number
	start: string
	end: string
}

export type StepReport = Omit<AgentReport, 'label'> & { agents: number; seconds: number }

/** What a round of `review-stack` found and did, as its result gives it. */
export type RoundSummary = {
	round: number
	reviewed: number[]
	raised: number
	duplicates: number
	kept: { blocker: number; suggestion: number; question: number }
	moved: number
	threadsResolved: number
	threadsOpen: number
	fixed: number[]
}

export type ReviewResult = {
	ready: boolean
	handBack: string[]
	prs?: number[]
	rounds?: RoundSummary[]
}

/** Marks the summary comment, to find it again: `gh api repos/{owner}/{repo}/issues/comments --paginate`. */
export const METRICS_MARKER = 'review-stack-metrics'

const NESTED = /^▸ (.+)$/

const ROUND_PHASE = /^Round \d+$/

const ROUND = /(?:^|:)r(\d+)(?::|$)/

/**
 * Sums the usage of an agent transcript. A message is written once per content block, with the same
 * id and the same usage: each id counts once. Attachment lines carry the time of the session that
 * started the run, not of the agent: they are left out of the duration, and so is any line with the
 * same time as the first of them, such as the first user line of an agent started late in the run.
 */
export const readAgent = (lines: TranscriptLine[], label: string, phase: string): AgentReport => {
	const usages = new Map<string, Usage>()
	for (const line of lines) {
		if (line.type === 'assistant' && line.message?.id && line.message.usage) {
			usages.set(line.message.id, line.message.usage)
		}
	}
	const sessionStart = lines.find((line) => line.type === 'attachment')?.timestamp
	const times = lines
		.filter((line) => line.type !== 'attachment' && line.timestamp && line.timestamp !== sessionStart)
		.map((line) => line.timestamp ?? '')
		.sort()
	const round = ROUND.exec(label)?.[1]
	// The journal gives the agents of a nested workflow its name as phase (`▸ review-stack`): their label names the step
	const nested = NESTED.exec(phase)?.[1]
	const kind = label.split(':')[0] ?? ''
	// review-stack groups the agents of a round under `Round <n>`: their label names the step
	const roundStep = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`
	const step = nested ? `${nested} · ${kind}` : ROUND_PHASE.test(phase) ? roundStep : phase
	const sum = (key: UsageField): number => [...usages.values()].reduce((total, usage) => total + (usage[key] ?? 0), 0)
	return {
		label,
		step: round ? `round ${round} · ${step}` : step,
		turns: usages.size,
		newTokens: sum('input_tokens') + sum('cache_creation_input_tokens'),
		cacheReadTokens: sum('cache_read_input_tokens'),
		outputTokens: sum('output_tokens'),
		start: times.at(0) ?? '',
		end: times.at(-1) ?? ''
	}
}

const seconds = (start: string, end: string): number =>
	start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 1000) : 0

/** Groups the agents by step, in the order the steps started. Agents of a step run in parallel: its duration is wall-clock. */
export const summarize = (agents: AgentReport[]): StepReport[] => {
	const steps = new Map<string, StepReport>()
	for (const agent of [...agents].sort((a, b) => a.start.localeCompare(b.start))) {
		const step = steps.get(agent.step)
		if (!step) {
			const { label: _label, ...rest } = agent
			steps.set(agent.step, { ...rest, agents: 1, seconds: 0 })
			continue
		}
		step.agents += 1
		step.turns += agent.turns
		step.newTokens += agent.newTokens
		step.cacheReadTokens += agent.cacheReadTokens
		step.outputTokens += agent.outputTokens
		step.start = step.start < agent.start ? step.start : agent.start
		step.end = step.end > agent.end ? step.end : agent.end
	}
	return [...steps.values()].map((step) => ({ ...step, seconds: seconds(step.start, step.end) }))
}

const thousands = (tokens: number): string => `${Math.round(tokens / 1000)}k`

const total = (step: Pick<StepReport, 'newTokens' | 'cacheReadTokens' | 'outputTokens'>): number =>
	step.newTokens + step.cacheReadTokens + step.outputTokens

/** A Markdown table: one row per step, then the total of the run. */
export const formatReport = (steps: StepReport[]): string => {
	const row = (cells: (string | number)[]): string => `| ${cells.join(' | ')} |`
	const all = summarize(steps.map((step) => ({ ...step, label: '', step: 'Total' })))[0]
	const lines = [
		row(['Step', 'Agents', 'Turns', 'New', 'Cache read', 'Output', 'Total', 'Seconds']),
		row(['---', '---:', '---:', '---:', '---:', '---:', '---:', '---:'])
	]
	for (const step of all ? [...steps, { ...all, agents: steps.reduce((n, step) => n + step.agents, 0) }] : steps) {
		lines.push(
			row([
				step.step,
				step.agents,
				step.turns,
				thousands(step.newTokens),
				thousands(step.cacheReadTokens),
				thousands(step.outputTokens),
				thousands(total(step)),
				step.seconds
			])
		)
	}
	return lines.join('\n')
}

const numbers = (prs: number[]): string => prs.map((pr) => `#${pr}`).join(', ') || '—'

/** The comment the local agent posts on each pull request of the stack, before the approval. */
export const formatSummary = (result: ReviewResult, steps: StepReport[]): string => {
	const row = (cells: (string | number)[]): string => `| ${cells.join(' | ')} |`
	const rounds = result.rounds ?? []
	const lines = [
		'## review-stack summary',
		'',
		result.ready ? 'Ready to merge.' : `Handed back: ${result.handBack.join('; ')}`,
		'',
		'### Findings per round',
		'',
		row([
			'Round',
			'Reviewed',
			'Raised',
			'Duplicates',
			'Blockers',
			'Suggestions',
			'Questions',
			'Moved',
			'Threads resolved',
			'Threads open',
			'Fixed'
		]),
		row(['---:', '---', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---']),
		...rounds.map((round) =>
			row([
				round.round,
				numbers(round.reviewed),
				round.raised,
				round.duplicates,
				round.kept.blocker,
				round.kept.suggestion,
				round.kept.question,
				round.moved,
				round.threadsResolved,
				round.threadsOpen,
				numbers(round.fixed)
			])
		),
		'',
		'### Time and tokens per step',
		'',
		formatReport(steps),
		'',
		`<!-- ${METRICS_MARKER} ${JSON.stringify({ ...result, steps })} -->`
	]
	return lines.join('\n')
}

const readLines = (path: string): TranscriptLine[] =>
	readFileSync(path, 'utf8')
		.split('\n')
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line) as TranscriptLine)

/** Reads every agent the journal started, with the label and the phase the workflow gave it. */
export const readRun = (directory: string): AgentReport[] => {
	const files = new Set(readdirSync(directory))
	const started = readFileSync(join(directory, 'journal.jsonl'), 'utf8')
		.split('\n')
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line) as { type?: string; agentId?: string; label?: string; phase?: string })
		.filter((entry) => entry.type === 'started' && entry.agentId && files.has(`agent-${entry.agentId}.jsonl`))
	return started.map((entry) =>
		readAgent(readLines(join(directory, `agent-${entry.agentId}.jsonl`)), entry.label ?? '', entry.phase ?? '')
	)
}

if (import.meta.main) {
	const [directory, output] = process.argv.slice(2)
	if (!directory) {
		console.log('Usage: bun scripts/workflow-report.ts <transcript directory> [<output file of the run>]')
		process.exit(1)
	}
	const steps = summarize(readRun(directory))
	const result = output ? (JSON.parse(readFileSync(output, 'utf8')) as { result?: ReviewResult }).result : undefined
	console.log(result ? formatSummary(result, steps) : formatReport(steps))
}

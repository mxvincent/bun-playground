/**
 * The mechanical steps of the `review-stack` workflow: git and GitHub commands, run without an agent.
 *
 * - `discover` finds the layers of the stack, bottom to top, and the open review threads.
 * - `prepare` copies each layer to a branch of the run and rebases the stack on `origin/main`.
 * - `publish` pushes the stack once per round, opens the pull requests that do not exist yet, and
 *   replays the rounds: each review on the commit it read, the replies, the resolutions. GitHub sees
 *   the commits arrive between the reviews, as during a review on GitHub, and marks a comment
 *   outdated when a later commit changes its line.
 *
 * A workflow script cannot run a command, so a small agent runs `discover` and `prepare` and returns
 * their output. Their input comes on stdin, with its hash: an input copied wrong by the agent is
 * refused. The input of `publish`, the ledger of the run, is too long for a model to copy without
 * error: the workflow returns it, and the agent that ran the workflow passes the output file of the
 * run, which the Workflow tool writes.
 *
 * Usage: `bun scripts/review-stack.ts <discover|prepare> --hash <hash> < input.json`
 *        `bun scripts/review-stack.ts publish <output file of the run>`
 * See docs/conventions/code-review.md#run-by-the-local-agent and docs/adr/0001-review-rounds-run-locally.md.
 */
import { dirname, join } from 'node:path'

export type Severity = 'blocker' | 'suggestion' | 'question'

export type Post = {
	round: number
	by: 'author' | 'reviewer'
	body: string
	/** The fix commit of the reply: its layer and its index among the commits of the layer, from 1 */
	fix: { layer: string; index: number } | null
}

/** A thread of the ledger of the workflow: a finding, posted on the layer `layer`, at the line of commit `sha`. */
export type Thread = {
	id: string
	round: number
	layer: string
	target: string
	file: string
	line: number
	sha: string
	/** The index of `sha` among the commits of its layer, from 1: it finds the commit again after a rebase */
	index: number
	severity: Severity
	body: string
	posts: Post[]
	resolved: { round: number; by: 'author' | 'reviewer' } | null
}

export type Layer = { branch: string; pr: number | null; issue: number | null }

export type PublishInput = {
	prefix: string
	isNew: boolean
	layers: Layer[]
	/** SHA of `origin/<branch>` at the start of the run, null when the branch was not on origin */
	remote: Record<string, string | null>
	/** SHA of the local branch at the start of the run, null when there was none */
	local: Record<string, string | null>
	/** The number of commits of each layer when each round read it */
	rounds: { round: number; heads: Record<string, number> }[]
	threads: Thread[]
}

export type ReviewComment = {
	thread: string
	path: string
	line: number
	/** The commit the comment was written on, before a rebase */
	readAt: string
	body: string
	/** The layer the fix belongs to, when it is not the layer of the comment */
	target: string | null
}

export type Action =
	| { kind: 'push'; heads: Record<string, string> }
	| { kind: 'review'; layer: string; round: number; commit: string; body: string; comments: ReviewComment[] }
	| { kind: 'reply'; layer: string; thread: string; body: string }
	| { kind: 'resolve'; layer: string; thread: string }

/** FNV-1a, 32 bits, in hexadecimal: the workflow computes the same hash of the input it sends. */
export const hashText = (text: string): string => {
	let hash = 0x811c9dc5
	for (const character of text) {
		const code = character.codePointAt(0) ?? 0
		hash ^= code
		hash = Math.imul(hash, 0x01000193) >>> 0
	}
	return hash.toString(16).padStart(8, '0')
}

/** The issue a pull request closes, from the first `Closes #<n>` of its body. */
export const parseIssue = (body: string): number | null => {
	const match = /\bCloses #(?<issue>\d+)/i.exec(body)
	return match?.groups?.issue ? Number(match.groups.issue) : null
}

/**
 * The line of the same code after a change, from `git diff -U0 <before> <after> -- <file>`. A line in
 * a changed hunk has no counterpart: null.
 */
export const mapLine = (diff: string, line: number): number | null => {
	let shift = 0
	for (const header of diff.split('\n').filter((text) => text.startsWith('@@'))) {
		const match = /^@@ -(?<oldStart>\d+)(?:,(?<oldCount>\d+))? \+(?<newStart>\d+)(?:,(?<newCount>\d+))? @@/.exec(header)
		if (!match?.groups) {
			continue
		}
		const oldStart = Number(match.groups.oldStart)
		const oldCount = match.groups.oldCount === undefined ? 1 : Number(match.groups.oldCount)
		const newCount = match.groups.newCount === undefined ? 1 : Number(match.groups.newCount)
		// A hunk that only adds lines starts after line oldStart; the others replace oldStart..oldStart+oldCount-1
		const lastRemoved = oldCount === 0 ? oldStart : oldStart + oldCount - 1
		if (oldCount > 0 && line >= oldStart && line <= lastRemoved) {
			return null
		}
		if (line > lastRemoved) {
			shift += newCount - oldCount
		}
	}
	return line + shift
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * The actions that replay the ledger on GitHub, in the order of the run. Each round: push the commits
 * the round read, settle the open threads, post the review of each layer, push the fix commits, then
 * the replies of the author and the threads they resolve.
 */
export const planReplay = (input: PublishInput, commits: Record<string, string[]>): Action[] => {
	const branches = input.layers.map((layer) => layer.branch)
	const commitAt = (branch: string, index: number): string => {
		const list = commits[branch] ?? []
		return list[index - 1] ?? list.at(-1) ?? ''
	}
	const headsAt = (counts: Record<string, number>): Record<string, string> =>
		Object.fromEntries(branches.map((branch) => [branch, commitAt(branch, counts[branch] ?? Number.MAX_SAFE_INTEGER)]))
	const finalHeads = headsAt({})
	const actions: Action[] = []
	for (const [position, { round, heads }] of input.rounds.entries()) {
		actions.push({ kind: 'push', heads: headsAt(heads) })
		for (const thread of input.threads) {
			for (const post of thread.posts.filter((p) => p.round === round && p.by === 'reviewer')) {
				actions.push({ kind: 'reply', layer: thread.layer, thread: thread.id, body: post.body })
			}
			if (thread.resolved?.round === round && thread.resolved.by === 'reviewer') {
				actions.push({ kind: 'resolve', layer: thread.layer, thread: thread.id })
			}
		}
		for (const branch of branches) {
			const created = input.threads.filter((thread) => thread.round === round && thread.layer === branch)
			const [first] = created
			if (!first) {
				continue
			}
			const count = (severity: Severity): number => created.filter((thread) => thread.severity === severity).length
			actions.push({
				kind: 'review',
				layer: branch,
				round,
				commit: commitAt(branch, first.index),
				body: `Review round ${round}: ${plural(count('blocker'), 'blocker')}, ${plural(count('suggestion'), 'suggestion')}, ${plural(count('question'), 'question')}.`,
				comments: created.map((thread) => ({
					thread: thread.id,
					path: thread.file,
					line: thread.line,
					readAt: thread.sha,
					body: thread.body,
					target: thread.target === thread.layer ? null : thread.target
				}))
			})
		}
		const next = input.rounds[position + 1]
		actions.push({ kind: 'push', heads: next ? headsAt(next.heads) : finalHeads })
		for (const thread of input.threads) {
			for (const post of thread.posts.filter((p) => p.round === round && p.by === 'author')) {
				const fix = post.fix ? commitAt(post.fix.layer, post.fix.index) : ''
				actions.push({
					kind: 'reply',
					layer: thread.layer,
					thread: thread.id,
					body: fix ? `${post.body}\n\nFixed in ${fix}.` : post.body
				})
			}
			if (thread.resolved?.round === round && thread.resolved.by === 'author') {
				actions.push({ kind: 'resolve', layer: thread.layer, thread: thread.id })
			}
		}
	}
	actions.push({ kind: 'push', heads: finalHeads })
	// A push of the heads that the last push sent already is no push
	let last = ''
	return actions.filter((action) => {
		if (action.kind !== 'push') {
			return true
		}
		const heads = JSON.stringify(action.heads)
		const isNew = heads !== last
		last = heads
		return isNew
	})
}

// --- Commands

export type Result = { isOk: boolean; out: string; err: string }

const run = (command: string[], options: { cwd?: string; stdin?: string; timeout?: number } = {}): Result => {
	const result = Bun.spawnSync(command, {
		cwd: options.cwd,
		stdin: options.stdin === undefined ? 'ignore' : new TextEncoder().encode(options.stdin),
		timeout: options.timeout
	})
	return { isOk: result.exitCode === 0, out: result.stdout.toString().trim(), err: result.stderr.toString().trim() }
}

const git = (...parameters: string[]): Result => run(['git', ...parameters])
const gitIn = (cwd: string, ...parameters: string[]): Result => run(['git', ...parameters], { cwd })
const sha = (reference: string): string | null => {
	const result = git('rev-parse', '--verify', '--quiet', `${reference}^{commit}`)
	return result.isOk ? result.out : null
}

const gh = (...parameters: string[]): Result => run(['gh', ...parameters])
const ghJson = <T>(parameters: string[], stdin?: string): T | null => {
	const result = run(['gh', ...parameters], { stdin })
	return result.isOk ? (JSON.parse(result.out || 'null') as T) : null
}

const mainCheckout = (): string => dirname(git('rev-parse', '--path-format=absolute', '--git-common-dir').out)

const runBranch = (prefix: string, branch: string): string => `${prefix}/${branch}`

const isAncestor = (ancestor: string, descendant: string): boolean =>
	git('merge-base', '--is-ancestor', ancestor, descendant).isOk

/** The number of commits of each layer of the run, on its base: origin/main for the bottom one, the layer below for the others. */
const countCommits = (prefix: string, branches: string[]): Record<string, number> =>
	Object.fromEntries(
		branches.map((branch, index) => {
			const below = branches[index - 1]
			const base = below ? runBranch(prefix, below) : 'origin/main'
			return [branch, Number(git('rev-list', '--count', `${base}..${runBranch(prefix, branch)}`).out)]
		})
	)

const listCommits = (prefix: string, branches: string[]): Record<string, string[]> =>
	Object.fromEntries(
		branches.map((branch, index) => {
			const below = branches[index - 1]
			const base = below ? runBranch(prefix, below) : 'origin/main'
			const out = git('rev-list', '--reverse', `${base}..${runBranch(prefix, branch)}`).out
			return [branch, out ? out.split('\n') : []]
		})
	)

type Rebased = { conflict: string | null; problem: string }

/**
 * Rebases the branches of the run, bottom to top: the bottom one on origin/main, each other one on
 * the branch of the run below, from `previous`, the head of that branch before its rebase. Returns
 * the layer of a conflict, after it aborts the rebase and puts every branch of the run back on its
 * head in `previous`: the run stays on its old base, whole. A worktree that cannot be created is a
 * problem, not a conflict: no rebase ran.
 */
const rebaseStack = (prefix: string, branches: string[], previous: Record<string, string>): Rebased => {
	const worktree = join(mainCheckout(), '.claude', 'worktrees', `rebase-${branches[0]}`)
	gitIn(mainCheckout(), 'worktree', 'remove', '--force', worktree)
	const added = git('worktree', 'add', '--detach', worktree, 'origin/main')
	if (!added.isOk) {
		return { conflict: null, problem: `the worktree of the rebase was not created: ${added.err}` }
	}
	let conflict: string | null = null
	try {
		for (const [index, branch] of branches.entries()) {
			const below = branches[index - 1]
			gitIn(worktree, 'switch', runBranch(prefix, branch))
			const rebase = below
				? gitIn(worktree, 'rebase', '--onto', runBranch(prefix, below), previous[below] ?? '')
				: gitIn(worktree, 'rebase', 'origin/main')
			if (!rebase.isOk) {
				gitIn(worktree, 'rebase', '--abort')
				conflict = branch
				break
			}
		}
	} finally {
		gitIn(worktree, 'switch', '--detach')
		git('worktree', 'remove', '--force', worktree)
	}
	if (conflict) {
		for (const branch of branches) {
			git('branch', '-f', runBranch(prefix, branch), previous[branch] ?? '')
		}
	}
	return { conflict, problem: '' }
}

/** An unresolved thread already on a pull request before the run, given to the reviewers as context */
type OpenThread = { branch: string; path: string; line: number | null; body: string }

type ReviewThreadNode = {
	id: string
	isResolved: boolean
	path: string
	line: number | null
	comments: { nodes: { databaseId: number; body: string }[] }
}

type ReviewThreadPage = {
	data: { repository: { pullRequest: { reviewThreads: { nodes: ReviewThreadNode[] } } } }
}

const reviewThreads = (repository: string, pr: number): ReviewThreadNode[] => {
	const [owner, name] = repository.split('/')
	// A pull request can hold more than the 100 threads of a page: gh follows `endCursor`
	const pages = ghJson<ReviewThreadPage[]>([
		'api',
		'graphql',
		'--paginate',
		'--slurp',
		'-f',
		`query=query($owner: String!, $name: String!, $pr: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $pr) { reviewThreads(first: 100, after: $endCursor) { nodes { id isResolved path line comments(first: 1) { nodes { databaseId body } } } pageInfo { hasNextPage endCursor } } } } }`,
		'-F',
		`owner=${owner}`,
		'-F',
		`name=${name}`,
		'-F',
		`pr=${pr}`
	])
	return (pages ?? []).flatMap((page) => page.data.repository.pullRequest.reviewThreads.nodes)
}

const repositoryName = (): string => gh('repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner').out

type DiscoverInput = { prs?: number[]; layers?: { issue: number; branch: string }[] }
type Discovered = { problem: string; layers: (Layer & { base: string })[]; threads: OpenThread[] }

const discover = (input: DiscoverInput): Discovered => {
	git('fetch', '--quiet', 'origin')
	if (input.layers?.length) {
		const layers = input.layers.map((layer, index) => ({
			branch: layer.branch,
			pr: null,
			issue: layer.issue,
			base: input.layers?.[index - 1]?.branch ?? 'main'
		}))
		for (const [index, layer] of layers.entries()) {
			if (!sha(layer.branch)) {
				return { problem: `The local branch \`${layer.branch}\` does not exist`, layers, threads: [] }
			}
			const below = layers[index - 1]
			if (below && !isAncestor(below.branch, layer.branch)) {
				return { problem: `\`${layer.branch}\` is not based on \`${below.branch}\``, layers, threads: [] }
			}
		}
		return { problem: '', layers, threads: [] }
	}
	let numbers = input.prs ?? []
	if (!numbers.length) {
		const stack = ghJson<{ branches: { pr?: { number: number } }[] }>(['stack', 'view', '--json'])
		numbers = (stack?.branches ?? []).flatMap((branch) => (branch.pr ? [branch.pr.number] : []))
	}
	if (!numbers.length) {
		const current = ghJson<{ number: number }>(['pr', 'view', '--json', 'number'])
		numbers = current ? [current.number] : []
	}
	const repository = repositoryName()
	const layers: Discovered['layers'] = []
	const threads: OpenThread[] = []
	for (const number of numbers) {
		const pr = ghJson<{ headRefName: string; baseRefName: string; state: string; body: string }>([
			'pr',
			'view',
			String(number),
			'--json',
			'headRefName,baseRefName,state,body'
		])
		if (!pr) {
			return { problem: `#${number} not found`, layers, threads }
		}
		if (pr.state !== 'OPEN') {
			return { problem: `#${number} is ${pr.state.toLowerCase()}`, layers, threads }
		}
		// The run rebases the bottom layer on origin/main: a bottom layer on another branch would take the commits of that branch
		// with it
		const expected = layers.at(-1)?.branch ?? 'main'
		if (pr.baseRefName !== expected) {
			return {
				problem: `#${number} is based on \`${pr.baseRefName}\`, not on \`${expected}\`: start the run from the bottom of the stack`,
				layers,
				threads
			}
		}
		layers.push({ branch: pr.headRefName, pr: number, issue: parseIssue(pr.body), base: pr.baseRefName })
		for (const thread of reviewThreads(repository, number).filter((node) => !node.isResolved)) {
			threads.push({
				branch: pr.headRefName,
				path: thread.path,
				line: thread.line,
				body: thread.comments.nodes[0]?.body ?? ''
			})
		}
	}
	return { problem: layers.length ? '' : 'No pull request found', layers, threads }
}

type PrepareInput = { prefix: string; isNew: boolean; branches: string[] }
type Prepared = {
	problem: string
	conflict: string | null
	heads: { branch: string; head: string; commits: number }[]
	remote: Record<string, string | null>
	local: Record<string, string | null>
}

const prepare = (input: PrepareInput): Prepared => {
	const { prefix, branches } = input
	git('fetch', '--quiet', 'origin')
	const remote = Object.fromEntries(branches.map((branch) => [branch, sha(`origin/${branch}`)]))
	const local = Object.fromEntries(branches.map((branch) => [branch, sha(branch)]))
	const empty = { heads: [], remote, local, conflict: null }
	const left = git('for-each-ref', '--format=%(refname:short)', `refs/heads/${prefix}/`).out
	if (left) {
		return { ...empty, problem: `A stopped run left its branches: ${left.split('\n').join(', ')}` }
	}
	// Every source is checked before the first branch of the run: a missing one leaves no branch behind
	const sources: Record<string, string> = {}
	for (const branch of branches) {
		const source = input.isNew ? local[branch] : remote[branch]
		if (!source) {
			return { ...empty, problem: `\`${input.isNew ? branch : `origin/${branch}`}\` does not exist` }
		}
		sources[branch] = source
	}
	for (const branch of branches) {
		git('branch', runBranch(prefix, branch), sources[branch] ?? '')
	}
	const { conflict, problem } = rebaseStack(prefix, branches, sources)
	if (conflict || problem) {
		for (const branch of branches) {
			git('branch', '-D', runBranch(prefix, branch))
		}
		return { ...empty, conflict, problem }
	}
	const counts = countCommits(prefix, branches)
	return {
		problem: '',
		conflict: null,
		heads: branches.map((branch) => ({
			branch,
			head: sha(runBranch(prefix, branch)) ?? '',
			commits: counts[branch] ?? 0
		})),
		remote,
		local
	}
}

type Published = {
	/** No push failed: origin holds every commit of the run, possibly with nothing to push */
	isPushed: boolean
	prs: Record<string, number>
	moved: { thread: string; reason: string }[]
	checks: { pr: number; state: ChecksState }[]
	stale: string[]
	problem: string
}

const FOOTER = '🤖 Generated with [Claude Code](https://claude.com/claude-code)'

/**
 * The time the waits of publish may take, for every stack of the output file together: the agent that
 * runs the script stops it after 600 s, and the output must come before. Every stack is published
 * before the waits on the checks, so that these waits do not use up the time of the next stack.
 */
const PUBLISH_BUDGET_IN_MILLISECONDS = 540_000

/** Opens the pull request of a layer, from its first commit, with the assignee and the labels of its issue. */
const openPullRequest = (layer: Layer, base: string, firstCommit: string): number | null => {
	const title = git('log', '-1', '--format=%s', firstCommit).out
	const message = git('log', '-1', '--format=%b', firstCommit).out
	const body = message
		.split('\n')
		.filter((line) => !line.startsWith('Co-Authored-By:'))
		.join('\n')
		.trim()
	const labels = layer.issue
		? (ghJson<{ labels: { name: string }[] }>(['issue', 'view', String(layer.issue), '--json', 'labels'])?.labels ?? [])
		: []
	const created = gh(
		'pr',
		'create',
		'--base',
		base,
		'--head',
		layer.branch,
		'--title',
		title,
		'--body',
		body.includes(FOOTER) ? body : `${body}\n\n${FOOTER}`,
		'--assignee',
		'@me',
		...labels.flatMap((label) => ['--label', label.name])
	)
	const number = /\/pull\/(?<number>\d+)/.exec(created.out)?.groups?.number
	return number ? Number(number) : null
}

/**
 * The state of the checks of a pull request, from `gh pr checks --json bucket`: `none` when GitHub
 * reports no check on the head (none started yet, or the pull request conflicts with its base),
 * `unknown` when `gh` failed for another reason (network, rate limit).
 */
export type ChecksState = 'green' | 'red' | 'pending' | 'none' | 'unknown'

export const checksState = (result: Result): ChecksState => {
	if (!result.isOk) {
		return /no checks reported/.test(result.err) ? 'none' : 'unknown'
	}
	const buckets = (JSON.parse(result.out || '[]') as { bucket: string }[]).map((check) => check.bucket)
	if (buckets.length === 0) {
		return 'none'
	}
	if (buckets.some((bucket) => bucket === 'fail' || bucket === 'cancel')) {
		return 'red'
	}
	return buckets.includes('pending') ? 'pending' : 'green'
}

const readChecks = (pr: number): ChecksState => checksState(run(['gh', 'pr', 'checks', String(pr), '--json', 'bucket']))

/** The state of the checks of a pull request, waiting for them until `deadline`. */
const waitForChecks = (pr: number, deadline: number): ChecksState => {
	let state = readChecks(pr)
	// GitHub registers the checks of a pushed head a few seconds after the push
	for (let attempt = 0; state === 'none' && attempt < 6 && Date.now() < deadline; attempt++) {
		Bun.sleepSync(10_000)
		state = readChecks(pr)
	}
	const remaining = deadline - Date.now()
	if (state === 'pending' && remaining > 0) {
		run(['gh', 'pr', 'checks', String(pr), '--watch', '--interval', '10'], { timeout: remaining })
		state = readChecks(pr)
	}
	return state
}

/**
 * Waits until GitHub shows `head` as the head of the pull request: a review on a commit it does not know
 * yet fails. It reads the head at least once, even after `deadline`.
 */
const waitForHead = (repository: string, pr: number, head: string, deadline: number): boolean => {
	for (let attempt = 1; ; attempt++) {
		if (gh('api', `repos/${repository}/pulls/${pr}`, '-q', '.head.sha').out === head) {
			return true
		}
		if (attempt >= 30 || Date.now() >= deadline) {
			return false
		}
		Bun.sleepSync(2000)
	}
}

/**
 * Publishes one stack, without waiting for its checks: `waitForStackChecks` does once every stack is
 * published. `deadline` is shared by every stack of the run: the waits of one shorten those of the next.
 */
const publish = (input: PublishInput, deadline: number): Published => {
	const { prefix } = input
	const branches = input.layers.map((layer) => layer.branch)
	const result: Published = { isPushed: true, prs: {}, moved: [], checks: [], stale: [], problem: '' }
	for (const layer of input.layers) {
		if (layer.pr) {
			result.prs[layer.branch] = layer.pr
		}
	}
	git('fetch', '--quiet', 'origin')
	const bottom = branches[0]
	const problems: string[] = []
	if (bottom && !isAncestor('origin/main', runBranch(prefix, bottom))) {
		const previous = Object.fromEntries(branches.map((branch) => [branch, sha(runBranch(prefix, branch)) ?? '']))
		const { conflict, problem } = rebaseStack(prefix, branches, previous)
		if (conflict) {
			problems.push(`main moved and \`${conflict}\` conflicts with it: the rounds are published on the old base`)
		} else if (problem) {
			problems.push(`main moved, but ${problem}: the rounds are published on the old base`)
		}
	}
	const commits = listCommits(prefix, branches)
	const repository = repositoryName()
	// What origin holds: the lease of each push
	const onOrigin: Record<string, string> = Object.fromEntries(
		branches.map((branch) => [branch, input.remote[branch] ?? ''])
	)
	const comments = new Map<string, { pr: number; id: number }>()
	let isLinked = !input.isNew

	const push = (heads: Record<string, string>): boolean => {
		const changed = branches.filter((branch) => heads[branch] && heads[branch] !== onOrigin[branch])
		if (!changed.length) {
			return true
		}
		const pushed = git(
			'push',
			'--atomic',
			...changed.map((branch) => `--force-with-lease=${branch}:${onOrigin[branch] ?? ''}`),
			'origin',
			...changed.map((branch) => `${heads[branch]}:refs/heads/${branch}`)
		)
		if (!pushed.isOk) {
			problems.push(`push failed: ${pushed.err}`)
			result.isPushed = false
			return false
		}
		for (const branch of changed) {
			onOrigin[branch] = heads[branch] ?? ''
		}
		// The pull requests of a new stack open on the first push
		for (const [index, layer] of input.layers.entries()) {
			if (!result.prs[layer.branch]) {
				const number = openPullRequest(layer, branches[index - 1] ?? 'main', commits[layer.branch]?.[0] ?? '')
				if (number) {
					result.prs[layer.branch] = number
				} else {
					problems.push(`the pull request of \`${layer.branch}\` did not open`)
				}
			}
		}
		if (!isLinked && branches.length > 1 && input.layers.every((layer) => result.prs[layer.branch])) {
			gh('stack', 'link', ...branches)
			isLinked = true
		}
		for (const branch of changed) {
			const pr = result.prs[branch]
			if (pr && !waitForHead(repository, pr, heads[branch] ?? '', deadline)) {
				problems.push(`#${pr} did not show ${heads[branch]} as its head`)
			}
		}
		return true
	}

	const postComment = (pr: number, commit: string, comment: ReviewComment, body: string): number | null => {
		const posted = (fields: Record<string, unknown>): number | null =>
			ghJson<{ id: number }>(
				['api', `repos/${repository}/pulls/${pr}/comments`, '--input', '-'],
				JSON.stringify(fields)
			)?.id ?? null
		const line = posted({ ['commit_id']: commit, path: comment.path, line: comment.line, side: 'RIGHT', body })
		if (line) {
			return line
		}
		result.moved.push({
			thread: comment.thread,
			reason: `line ${comment.line} refused on ${commit}: posted on the file`
		})
		return posted({
			['commit_id']: commit,
			path: comment.path,
			['subject_type']: 'file',
			body: `Line ${comment.line}: ${body}`
		})
	}

	const review = (action: Extract<Action, { kind: 'review' }>): void => {
		const pr = result.prs[action.layer]
		if (!pr) {
			problems.push(`round ${action.round} of \`${action.layer}\` not posted: no pull request`)
			return
		}
		const placed: ReviewComment[] = []
		const unplaced: ReviewComment[] = []
		for (const comment of action.comments) {
			const target = comment.target ? result.prs[comment.target] : null
			const body = comment.target
				? `${comment.body}\n\nThe fix belongs to ${target ? `#${target}` : `\`${comment.target}\``}.`
				: comment.body
			const isMoved = !git('diff', '--quiet', comment.readAt, action.commit, '--', comment.path).isOk
			const line = isMoved
				? mapLine(git('diff', '-U0', comment.readAt, action.commit, '--', comment.path).out, comment.line)
				: comment.line
			if (line === null) {
				unplaced.push({ ...comment, body })
			} else {
				placed.push({ ...comment, line, body })
			}
		}
		const posted = ghJson<{ id: number }>(
			['api', `repos/${repository}/pulls/${pr}/reviews`, '--input', '-'],
			JSON.stringify({
				['commit_id']: action.commit,
				event: 'COMMENT',
				body: action.body,
				comments: placed.map((comment) => ({
					path: comment.path,
					line: comment.line,
					side: 'RIGHT',
					body: comment.body
				}))
			})
		)
		if (posted) {
			const created =
				// 30 comments a page by default: read every page
				ghJson<{ id: number; path: string; body: string }[][]>([
					'api',
					'--paginate',
					'--slurp',
					`repos/${repository}/pulls/${pr}/reviews/${posted.id}/comments?per_page=100`
				])?.flat() ?? []
			for (const comment of placed) {
				const match = created.find((c) => c.path === comment.path && c.body === comment.body)
				if (match) {
					comments.set(comment.thread, { pr, id: match.id })
				}
			}
		} else {
			// GitHub refused the review, usually for a line out of the diff: one comment at a time
			ghJson(
				['api', `repos/${repository}/pulls/${pr}/reviews`, '--input', '-'],
				JSON.stringify({ ['commit_id']: action.commit, event: 'COMMENT', body: action.body })
			)
			unplaced.push(...placed)
		}
		for (const comment of unplaced) {
			const id = postComment(pr, action.commit, comment, comment.body)
			if (id) {
				comments.set(comment.thread, { pr, id })
			} else {
				problems.push(`thread ${comment.thread} not posted on #${pr}`)
			}
		}
	}

	const threadIds = new Map<number, string>()
	const resolve = (thread: string): void => {
		const comment = comments.get(thread)
		if (!comment) {
			problems.push(`thread ${thread} not resolved: it was not posted`)
			return
		}
		if (!threadIds.has(comment.id)) {
			for (const node of reviewThreads(repository, comment.pr)) {
				const first = node.comments.nodes[0]
				if (first) {
					threadIds.set(first.databaseId, node.id)
				}
			}
		}
		const id = threadIds.get(comment.id)
		const isResolved =
			id &&
			gh(
				'api',
				'graphql',
				'-f',
				'query=mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }',
				'-F',
				`id=${id}`
			).isOk
		if (!isResolved) {
			problems.push(`thread ${thread} not resolved`)
		}
	}

	for (const action of planReplay(input, commits)) {
		if (action.kind === 'push') {
			if (!push(action.heads)) {
				break
			}
		} else if (action.kind === 'review') {
			review(action)
		} else if (action.kind === 'reply') {
			const comment = comments.get(action.thread)
			const isReplied =
				comment &&
				gh('api', `repos/${repository}/pulls/${comment.pr}/comments/${comment.id}/replies`, '-f', `body=${action.body}`)
					.isOk
			if (!isReplied) {
				problems.push(`reply in thread ${action.thread} not posted`)
			}
		} else {
			resolve(action.thread)
		}
	}

	// A failed push leaves fix commits that only the branches of the run hold: keep them
	if (result.isPushed) {
		result.stale = updateLocalBranches(input, onOrigin)
		for (const branch of branches) {
			git('branch', '-D', runBranch(prefix, branch))
		}
	}
	result.problem = problems.join('; ')
	return result
}

/** Waits for the checks of each pull request of a published stack, until `deadline`. */
const waitForStackChecks = (input: PublishInput, result: Published, deadline: number): void => {
	if (!result.isPushed) {
		return
	}
	for (const { branch } of input.layers) {
		const pr = result.prs[branch]
		if (pr) {
			result.checks.push({ pr, state: waitForChecks(pr, deadline) })
		}
	}
}

/**
 * Points each local branch at what was pushed, when it holds no commit the run does not: it is still
 * where the run read it, and that was on origin (or the run started from it). A branch checked out in
 * a worktree is left to its owner.
 */
const updateLocalBranches = (input: PublishInput, onOrigin: Record<string, string>): string[] => {
	const stale: string[] = []
	const checkedOut = git('worktree', 'list', '--porcelain').out
	for (const { branch } of input.layers) {
		const start = input.local[branch]
		const current = sha(branch)
		const pushed = onOrigin[branch]
		if (!start || !current || !pushed || current === pushed) {
			continue
		}
		const remote = input.remote[branch]
		const isHeld =
			current === start && (input.isNew || (remote !== null && remote !== undefined && isAncestor(start, remote)))
		if (!isHeld) {
			stale.push(`\`${branch}\`: it has commits the run does not hold`)
		} else if (
			checkedOut.includes(`branch refs/heads/${branch}\n`) ||
			checkedOut.endsWith(`branch refs/heads/${branch}`)
		) {
			stale.push(`\`${branch}\`: checked out in a worktree, update it with \`git pull --rebase\``)
		} else {
			git('branch', '-f', branch, pushed)
		}
	}
	return stale
}

/**
 * The publish inputs of a run, from the output file the Workflow tool writes: `result.publish` for
 * `review-stack`, one per stack for `deliver`, whose result holds the result of each `review-stack`.
 */
export const findPublishInputs = (value: unknown): PublishInput[] => {
	if (Array.isArray(value)) {
		return value.flatMap(findPublishInputs)
	}
	if (typeof value !== 'object' || value === null) {
		return []
	}
	const record = value as Record<string, unknown>
	const publish = record.publish as PublishInput | undefined
	if (publish && typeof publish.prefix === 'string' && Array.isArray(publish.layers)) {
		return [publish]
	}
	return Object.values(record).flatMap(findPublishInputs)
}

const USAGE =
	'Usage: bun scripts/review-stack.ts <discover|prepare> --hash <hash> < input.json, or bun scripts/review-stack.ts publish <output file of the run>'

if (import.meta.main) {
	const [command, flag, hash] = process.argv.slice(2)
	if (command === 'publish' && flag) {
		// The output file of the run, written by the Workflow tool: no model copies the ledger
		const inputs = findPublishInputs(JSON.parse(await Bun.file(flag).text()))
		if (!inputs.length) {
			console.log(JSON.stringify({ problem: `No publish input in ${flag}` }))
			process.exit(1)
		}
		const deadline = Date.now() + PUBLISH_BUDGET_IN_MILLISECONDS
		const results = inputs.map((input) => publish(input, deadline))
		inputs.forEach((input, index) => {
			const result = results[index]
			if (result) {
				waitForStackChecks(input, result, deadline)
			}
		})
		console.log(JSON.stringify(results.length === 1 ? results[0] : results))
		process.exit(results.every((result) => result.isPushed && !result.problem) ? 0 : 1)
	}
	const handler = command === 'discover' ? discover : command === 'prepare' ? prepare : undefined
	if (!handler || flag !== '--hash' || !hash) {
		console.log(JSON.stringify({ problem: USAGE }))
		process.exit(1)
	}
	const text = (await Bun.stdin.text()).trim()
	if (hashText(text) !== hash) {
		console.log(JSON.stringify({ problem: `The input does not match its hash ${hash}: copy it again, unchanged` }))
		process.exit(1)
	}
	console.log(JSON.stringify(handler(JSON.parse(text) as never)))
}

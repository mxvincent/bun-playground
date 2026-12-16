export const meta = {
	name: 'review-stack',
	description:
		'Run the review rounds of docs/conventions/code-review.md on a pull request or a stack, until it is ready to merge; the merge stays manual',
	whenToUse:
		'A pull request or a stack is ready for review. Args: { prs?: number[] (bottom to top, defaults to the checked out stack or pull request)}',
	phases: [
		{ title: 'Discover', detail: 'pull requests, branches and bases, bottom to top' },
		{ title: 'Review', detail: 'two independent reviewers per pull request, and one agent per open thread from the second round' },
		{ title: 'Submit review', detail: 'one verifier per pull request removes the duplicates, checks each finding, publishes the review and resolves the settled threads' },
		{ title: 'Fix', detail: 'one agent per pull request, each in its own worktree' },
		{ title: 'Submit changes', detail: 'fix commits applied bottom to top, pushed, and the replies posted' },
	],
}

const MAX_ROUNDS = 3

const SEVERITY = { type: 'string', enum: ['blocker', 'suggestion', 'question'] }
const FINDING = {
	type: 'object',
	properties: {
		file: { type: 'string', description: 'Path from the repository root' },
		line: { type: 'integer', description: 'Line of the file at the head of the pull request, inside a hunk of its diff' },
		severity: SEVERITY,
		pass: { type: 'string', enum: ['structure', 'bugs', 'performance', 'readability', 'conventions'] },
		title: { type: 'string', description: 'One line' },
		body: {
			type: 'string',
			description: 'The comment to post, in English, starting with the severity prefix, with the concrete case',
		},
		foundBy: { type: 'array', items: { type: 'string' }, description: 'Set by the workflow: the reviewers that raised it' },
	},
	required: ['file', 'line', 'severity', 'pass', 'title', 'body'],
}
const FINDINGS = {
	type: 'object',
	properties: { findings: { type: 'array', items: FINDING } },
	required: ['findings'],
}
const STACK = {
	type: 'object',
	properties: {
		isStack: { type: 'boolean' },
		problem: { type: 'string', description: 'Empty when the flow can start' },
		prs: {
			type: 'array',
			description: 'Bottom to top',
			items: {
				type: 'object',
				properties: {
					number: { type: 'integer' },
					branch: { type: 'string' },
					base: { type: 'string' },
				},
				required: ['number', 'branch', 'base'],
			},
		},
	},
	required: ['isStack', 'problem', 'prs'],
}
const VERDICTS = {
	type: 'object',
	properties: {
		verdicts: {
			type: 'array',
			description: 'One verdict per finding, in the order of the findings',
			items: {
				type: 'object',
				properties: {
					index: { type: 'integer' },
					duplicateOf: {
						type: ['integer', 'null'],
						description: 'Index of the finding this one repeats, which carries the verdict; null otherwise',
					},
					thread: {
						type: ['string', 'null'],
						description: 'Id of the open thread whose problem this finding raises again; null otherwise',
					},
					confirmed: { type: 'boolean' },
					reason: { type: 'string', description: 'The input or state you checked, and what the code actually does' },
				},
				required: ['index', 'confirmed', 'reason'],
			},
		},
		reviewUrl: { type: ['string', 'null'], description: 'URL of the posted review; null when no finding was kept' },
		comments: { type: 'integer', description: 'Inline comments posted' },
		resolvedThreads: { type: 'array', items: { type: 'string' }, description: 'Ids of the threads you resolved' },
	},
	required: ['verdicts', 'reviewUrl', 'comments', 'resolvedThreads'],
}
const FIXED = {
	type: 'object',
	properties: {
		commit: { type: ['string', 'null'], description: 'SHA of the fix commit, null when nothing was committed' },
		replies: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					commentId: { type: 'integer' },
					action: { type: 'string', enum: ['fixed', 'declined', 'answered', 'needs_author'] },
					reply: { type: 'string', description: 'The reply to post, in English, without the commit SHA' },
				},
				required: ['commentId', 'action', 'reply'],
			},
		},
	},
	required: ['commit', 'replies'],
}
const CHANGES_SUBMITTED = {
	type: 'object',
	properties: {
		pushed: { type: 'boolean' },
		fixCommits: {
			type: 'array',
			description: 'The fix commit of each pull request after the rebase',
			items: {
				type: 'object',
				properties: { number: { type: 'integer' }, commit: { type: 'string' } },
				required: ['number', 'commit'],
			},
		},
		problem: { type: 'string', description: 'Empty when every commit was applied, pushed and replied to' },
	},
	required: ['pushed', 'fixCommits', 'problem'],
}
const OPEN_THREADS = {
	type: 'object',
	properties: {
		threads: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					id: { type: 'string', description: 'GraphQL node id of the review thread' },
					path: { type: 'string' },
					line: { type: ['integer', 'null'] },
					blocker: { type: 'boolean', description: 'Its first comment starts with blocker:' },
				},
				required: ['id', 'path', 'line', 'blocker'],
			},
		},
	},
	required: ['threads'],
}
const THREAD_CHECK = {
	type: 'object',
	properties: {
		settled: { type: 'boolean', description: 'The fix resolves the finding, or the reason to decline holds' },
		point: { type: 'string', description: 'When not settled: what is still wrong, in English, ready to post as a reply' },
	},
	required: ['settled', 'point'],
}

const describe = (pr) => `pull request #${pr.number} (branch \`${pr.branch}\`, base \`${pr.base}\`)`
const READ_ONLY = `Do not change the working tree, do not check out a branch, and do not post anything on GitHub: \
read files with \`git show origin/<branch>:<path>\` after \`git fetch origin\`.`

// --- Discover

phase('Discover')
const stack = await agent(
	`Find the pull requests to review, bottom to top. ${
		args?.prs?.length
			? `They are ${args.prs.map((n) => `#${n}`).join(', ')}, in that order.`
			: 'Take the stack of the checked out branch (`gh stack view --json`), or its pull request when it is not in a stack.'
	} For each, give its number, head branch and base branch (\`gh pr view <n> --json number,headRefName,baseRefName,state\`). \
Set isStack when there are several pull requests or the branch is in a gh stack. Set problem when a pull request is not open, \
when the working tree is not clean (\`git status --porcelain\`), or when a base is neither \`main\`, nor the branch of \
the pull request below it, nor the head branch of an open pull request.`,
	{ phase: 'Discover', schema: STACK, effort: 'low', model: 'haiku' },
)
if (!stack || stack.problem || !stack.prs.length) {
	return { handBack: stack?.problem || 'No pull request found' }
}
const prs = stack.prs
log(`Reviewing ${prs.map((pr) => `#${pr.number}`).join(' <- ')}`)

// --- Steps

// The author writes the code on Opus; the reviewers run on other models, so that they do not share its blind spots.
const AUTHOR_MODEL = 'opus'
// The two reviewers differ, so that their blind spots do not add up: another model, and the passes in the reverse order
// (docs/conventions/code-review.md#rounds).
const PASSES = ['structure and organization', 'bugs and edge cases', 'performance', 'readability and maintainability', 'adherence to the conventions']
const REVIEWERS = [
	{ model: 'sonnet', passes: PASSES },
	{ model: 'fable', passes: [...PASSES].reverse() },
]

// Every round reviews the whole pull request.
async function review(pr) {
	const reviews = await parallel(
		REVIEWERS.map((reviewer, i) => () =>
			agent(
				`You are reviewer ${i + 1} of 2 of ${describe(pr)}. Review its diff (\`gh pr diff ${pr.number}\`) through every pass of \
the "Passes" section of docs/conventions/code-review.md, in this order: ${reviewer.passes.join(', ')}. Give the last pass the same \
attention as the first. Read the surrounding code where you need it. Report only findings that follow the "Comments" section: a \
line of the head of the pull request inside a hunk of the diff, a concrete case, a severity. Do not raise what CI checks, nor a \
problem that already has a review thread on the pull request (GraphQL \`reviewThreads\`). ${READ_ONLY}`,
				{ phase: 'Review', label: `review:#${pr.number}:${i + 1}:${reviewer.model}`, schema: FINDINGS, model: reviewer.model },
			),
		),
	)
	const found = reviews.flatMap((r, i) =>
		(r?.findings || []).map((f) => ({ ...f, foundBy: [`${i + 1}:${REVIEWERS[i].model}`] })),
	)
	if (reviews.filter(Boolean).length < 2) log(`#${pr.number}: a reviewer did not return; ${found.length} findings from one review`)
	return found
}

// From the second round, one agent per open thread checks the reply of the author, in parallel with the reviews. It reads
// only: the verifier resolves the thread, unless an agent raised a point on it (docs/conventions/code-review.md#rounds).
// A workflow script cannot call GitHub: a Haiku agent lists the threads first. Returns null when the list failed.
async function checkThreads(pr) {
	const list = await agent(
		`List the unresolved review threads of ${describe(pr)}: GraphQL \`reviewThreads(first: 100)\` with \`id isResolved path \
line comments(first: 1) { nodes { body } }\`. Return the unresolved ones only, with blocker set when their first comment starts \
with \`blocker:\`. Do not change anything.`,
		{ phase: 'Review', label: `threads:#${pr.number}`, schema: OPEN_THREADS, effort: 'low', model: 'haiku' },
	)
	if (!list) return null
	const checks = await parallel(
		list.threads.map((thread) => () =>
			agent(
				`You check one review thread of ${describe(pr)}: the thread \`${thread.id}\` on \`${thread.path}\`${
					thread.line ? ` line ${thread.line}` : ''
				}. Read all its comments (GraphQL \`node(id: "${thread.id}")\` as a \`PullRequestReviewThread\`), the reply of the \
author, and the code at the head of the branch. The thread is settled when the fix resolves the finding or the reason to decline \
holds. When it is not, write the point that is still wrong. Do not raise new findings. ${READ_ONLY}`,
				{ phase: 'Review', label: `thread:#${pr.number}:${thread.path}:${thread.line ?? ''}`, schema: THREAD_CHECK },
			),
		),
	)
	// A thread agent that does not return leaves its thread unsettled
	return list.threads.map((thread, i) => ({
		...thread,
		settled: Boolean(checks[i]?.settled),
		point: checks[i] ? checks[i].point : 'The check of this thread did not return.',
	}))
}

// One verifier per pull request removes the duplicates of the two reviews, checks each finding, publishes the kept ones, and
// resolves each open thread on which no agent raised a point. A group of duplicates becomes one finding, raised by every
// reviewer of the group. A finding without a confirmed verdict is dropped.
async function submitReview(pr, findings, threads, round) {
	const result = await agent(
		`You verify the findings of two independent reviews of ${describe(pr)}, publish the ones you keep, and settle the open \
review threads.\n
1. When several findings describe the same problem, choose one of them, the clearer with the higher severity, and set duplicateOf \
on the others to its index. When a finding raises again the problem of an open thread, set thread to the id of that thread.
2. Check each finding that is not a duplicate against the code. Confirm a finding only when you can name the input or state that \
triggers it and check from the code that the stated result is the actual one. When unsure, do not confirm. Do not report other \
problems.
3. When you confirm at least one finding without a thread, post one review on the pull request with exactly those findings: one \
inline comment each, at their file and line, with their body as given, on the head commit (\`gh pr view ${pr.number} --json \
headRefOid\`). Use \`gh api repos/{owner}/{repo}/pulls/${pr.number}/reviews\` with \`event: COMMENT\`: GitHub does not let the \
author request changes on their own pull request. The review body says "Review round ${round}" and counts the findings per \
severity. When you confirm none, post no review.
4. For each open thread: when its check is settled and no finding you confirmed has its id, resolve it \
(\`resolveReviewThread\`). Otherwise leave it open and reply in it (\`addPullRequestReviewThreadReply\`) with the point of its \
check, or the body of the confirmed finding that has its id.\n
Do not change the working tree and do not check out a branch: read files with \`git show origin/<branch>:<path>\` after \
\`git fetch origin\`. Return one verdict per finding, with its index, the review you posted and the threads you resolved.\n
Findings:\n${JSON.stringify(
			findings.map((f, index) => ({ index, ...f })),
			null,
			2,
		)}\n\nOpen threads, with the check of each:\n${JSON.stringify(threads, null, 2)}`,
		{ phase: 'Submit review', label: `submit-review:#${pr.number}`, schema: VERDICTS },
	)
	const verdicts = new Map((result?.verdicts || []).map((v) => [v.index, v]))
	// The finding that carries the verdict of each finding: itself, or the one it duplicates
	const primary = (index) => {
		const target = verdicts.get(index)?.duplicateOf
		return Number.isInteger(target) && target !== index && verdicts.has(target) && !Number.isInteger(verdicts.get(target).duplicateOf)
			? target
			: index
	}
	const confirmed = (index) => Boolean(verdicts.get(primary(index))?.confirmed)
	const foundBy = new Map()
	findings.forEach((finding, index) => {
		const p = primary(index)
		foundBy.set(p, [...new Set([...(foundBy.get(p) || []), ...finding.foundBy])])
	})
	// One finding per group of duplicates, raised by every reviewer of the group
	const groups = findings
		.map((finding, index) => ({
			...finding,
			foundBy: foundBy.get(index) || finding.foundBy,
			kept: confirmed(index),
			thread: verdicts.get(index)?.thread || null,
		}))
		.filter((_, index) => primary(index) === index)
	reviewed.push(...groups)
	// A confirmed finding on an open thread is a reply in that thread, not a new comment
	const kept = groups.filter((f) => f.kept && !f.thread).map(({ kept: _k, thread: _t, ...finding }) => finding)
	const points = groups.filter((f) => f.kept && f.thread)
	const resolved = new Set(result?.resolvedThreads || [])
	const open = threads.filter((t) => !resolved.has(t.id))
	const openBlockers = open.filter((t) => t.blocker || points.some((f) => f.thread === t.id && f.severity === 'blocker')).length
	if (!result) log(`#${pr.number}: the verifier did not return; every finding dropped`)
	// No verdict is not a clean review: the round hands back to the author
	const published = Boolean(result) && (!kept.length || (Boolean(result.reviewUrl) && result.comments === kept.length))
	log(`#${pr.number}: ${kept.length} of ${findings.length} findings kept, ${findings.filter((_, i) => primary(i) !== i).length} duplicates`)
	log(`#${pr.number}: ${threads.length - open.length} of ${threads.length} open threads resolved`)
	return { findings: kept, published, openThreads: open.length, openBlockers }
}

function fix(pr, round) {
	return agent(
		`You are the author of ${describe(pr)}. In this worktree, run \`git fetch origin && git switch --detach \
origin/${pr.branch}\`: another worktree may hold the branch, and only the SHA of your commit is needed. List the \
unresolved review threads of the pull request (GraphQL \`reviewThreads\`) and answer each one: fix a blocker; fix a suggestion or decline it with a reason; answer a question. Use needs_author only for a product decision you \
cannot take. Commit every fix of this round in one commit, \`fix: address review round ${round}\` (use the scope of the pull \
request title), after the type-check, the tests and \`bunx biome check --write\` pass on the workspaces you touched. Do not push \
and do not post the replies: return them.`,
		{ phase: 'Fix', label: `fix:#${pr.number}`, schema: FIXED, isolation: 'worktree', model: AUTHOR_MODEL },
	)
}

// When no round follows, the author resolves the threads they answered (docs/conventions/code-review.md#rounds).
function submitChanges(fixes, resolve) {
	return agent(
		`Apply the fix commits of this review round, bottom to top, then push them and post the replies.\n
Pull requests, bottom to top, with their fix commit (created in other worktrees of this repository) and replies:
${JSON.stringify(fixes, null, 2)}\n
Work only in this worktree: never switch branches in the main checkout or in another worktree, which someone else may be using. \
Run \`git fetch origin\` and record the SHA of \`origin/<branch>\` of every pull request. Then, bottom to top, for every pull \
request, with or without a commit:
1. \`git switch -C review/<branch> origin/<branch>\`.
2. Rebase it: the bottom pull request on \`origin/<base>\` (\`origin/main\` or the open pull request it is based on, as \
docs/conventions/commits-and-branches.md#commits-on-a-branch requires before a push); every other one with \
\`git rebase --onto review/<branch below> <recorded SHA of origin/<branch below>>\`.
3. \`git cherry-pick <commit>\` when it has a fix commit.
Resolve a conflict only when it is mechanical; otherwise abort and set problem, without pushing anything. Then push every branch \
that changed: \`git push --force-with-lease=<branch>:<recorded SHA> origin review/<branch>:<branch>\`. Find the SHA of each fix \
commit after the rebase, then reply to each comment (\`gh api repos/{owner}/{repo}/pulls/<n>/comments/<commentId>/replies\`): a \
fixed comment names its fix commit. Replies are in English. ${
			resolve ? 'Then resolve every thread you replied to (`resolveReviewThread`). ' : ''
		}Finally run \`git switch --detach\`, delete the \`review/*\` branches, \
and remove the worktrees that hold the fix commits (\`git worktree list --porcelain\`, then \`git worktree remove\` only when \
clean) and their local branches.`,
		{ phase: 'Submit changes', label: 'submit-changes', schema: CHANGES_SUBMITTED, isolation: 'worktree' },
	)
}

// --- Rounds

const handBack = []
const reviewed = [] // every finding of every round, with the reviewers that raised it and the verdict of the verifier

// What each reviewer raised, what the vote kept, and the kept findings it missed, per pass: the data to decide whether a
// pass needs a specialist reviewer.
function reviewerStats() {
	const kept = reviewed.filter((f) => f.kept)
	const byPass = (list) => list.reduce((acc, f) => ({ ...acc, [f.pass]: (acc[f.pass] || 0) + 1 }), {})
	return REVIEWERS.map((reviewer, i) => {
		const name = `${i + 1}:${reviewer.model}`
		const own = reviewed.filter((f) => f.foundBy.includes(name))
		return {
			reviewer: name,
			raised: own.length,
			kept: own.filter((f) => f.kept).length,
			keptAlone: kept.filter((f) => f.foundBy.length === 1 && f.foundBy[0] === name).length,
			missedByPass: byPass(kept.filter((f) => !f.foundBy.includes(name))),
		}
	})
}
let clean = false

for (let round = 1; round <= MAX_ROUNDS && !clean; round++) {
	log(`Round ${round}`)
	const results = await pipeline(
		prs,
		async (pr) => {
			const [findings, threads] = await parallel([() => review(pr), () => (round === 1 ? [] : checkThreads(pr))])
			return { findings: findings || [], threads }
		},
		async (r, pr) => {
			// Without the list of threads, count one open blocker thread, so that the round does not end clean
			const unknown = r.threads ? { openThreads: 0, openBlockers: 0 } : { openThreads: 1, openBlockers: 1 }
			const threads = r.threads || []
			if (!r.findings.length && !threads.length) return { findings: [], published: true, ...unknown }
			const v = await submitReview(pr, r.findings, threads, round)
			return { ...v, openThreads: v.openThreads + unknown.openThreads, openBlockers: v.openBlockers + unknown.openBlockers }
		},
	)

	prs.forEach((pr, i) => {
		if (!results[i]?.published) handBack.push(`#${pr.number}: the review of round ${round} was not published`)
	})
	if (handBack.length) break

	// A round that raised a blocker, or left a blocker thread open, calls another round.
	const blockers = results.reduce(
		(n, r) => n + r.findings.filter((f) => f.severity === 'blocker').length + r.openBlockers,
		0,
	)
	const open = results.reduce((n, r) => n + r.findings.length + r.openThreads, 0)
	log(`Round ${round}: ${blockers} blockers, ${open} threads to answer`)
	if (blockers && round === MAX_ROUNDS) {
		handBack.push(`A blocker remains after round ${MAX_ROUNDS}`)
		break
	}
	if (!open) {
		clean = true
		break
	}

	const answered = await parallel(
		prs.map((pr, i) => () =>
			results[i].findings.length || results[i].openThreads
				? fix(pr, round).then((f) => f || { commit: null, replies: [], failed: true })
				: { commit: null, replies: [] },
		),
	)
	const fixes = prs.map((pr, i) => ({ ...pr, commit: answered[i].commit || null, replies: answered[i].replies || [] }))
	prs.forEach((pr, i) => {
		if (answered[i].failed) handBack.push(`#${pr.number}: the fix agent of round ${round} did not return`)
	})
	for (const f of fixes) {
		for (const r of f.replies.filter((r) => r.action === 'needs_author')) {
			handBack.push(`#${f.number}, comment ${r.commentId}: ${r.reply}`)
		}
	}
	if (handBack.length) break

	const submitted = await submitChanges(fixes, !blockers)
	if (!submitted || submitted.problem || !submitted.pushed) {
		handBack.push(`Round ${round}: ${submitted?.problem || 'the fix commits were not submitted'}`)
		break
	}
	clean = !blockers
}

// --- Result: the merge stays manual. The author merges on GitHub, or asks the agent to (docs/conventions/code-review.md#rounds).

const reviewers = reviewerStats()
for (const r of reviewers) log(`Reviewer ${r.reviewer}: ${r.kept} of ${r.raised} kept, ${r.keptAlone} alone, missed ${JSON.stringify(r.missedByPass)}`)
return { ready: clean && !handBack.length, handBack, reviewers }

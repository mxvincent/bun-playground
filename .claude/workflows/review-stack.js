export const meta = {
	name: 'review-stack',
	description:
		'Run the review rounds of docs/conventions/code-review.md on a pull request or a stack, from the review to the merge',
	whenToUse:
		'A pull request or a stack is ready for review. Args: { prs?: number[] (bottom to top, defaults to the checked out stack or pull request), merge?: boolean (default true) }',
	phases: [
		{ title: 'Discover', detail: 'pull requests, branches and bases, bottom to top' },
		{ title: 'Review', detail: 'two independent reviewers per pull request, a check of the open threads, then a merge of their findings' },
		{ title: 'Verify', detail: 'one verifier per pull request checks each finding' },
		{ title: 'Publish', detail: 'one GitHub review per pull request' },
		{ title: 'Fix', detail: 'one agent per pull request, each in its own worktree' },
		{ title: 'Apply', detail: 'fix commits applied bottom to top, then pushed' },
		{ title: 'Merge', detail: 'rebase, green checks, then the merge of the stack' },
	],
}

const MAX_ROUNDS = 3
const MERGE = args?.merge !== false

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
					confirmed: { type: 'boolean' },
					reason: { type: 'string', description: 'The input or state you checked, and what the code actually does' },
				},
				required: ['index', 'confirmed', 'reason'],
			},
		},
	},
	required: ['verdicts'],
}
const PUBLISHED = {
	type: 'object',
	properties: { reviewUrl: { type: 'string' }, comments: { type: 'integer' } },
	required: ['reviewUrl', 'comments'],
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
const APPLIED = {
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
const THREADS = {
	type: 'object',
	properties: {
		openThreads: { type: 'integer', description: 'Review threads still unresolved after this check' },
		openBlockers: { type: 'integer', description: 'Unresolved threads whose first comment starts with blocker:' },
	},
	required: ['openThreads', 'openBlockers'],
}
const MERGED = {
	type: 'object',
	properties: { merged: { type: 'boolean' }, details: { type: 'string' } },
	required: ['merged', 'details'],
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
	{ phase: 'Discover', schema: STACK, effort: 'low' },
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
	if (found.length < 2) return found
	const merged = await agent(
		`Two reviewers reviewed ${describe(pr)} independently. Merge their findings: when two findings describe the same problem, \
keep one, the clearer, with the higher severity, and set its foundBy to the union of theirs. Change nothing else.\n\n${JSON.stringify(found, null, 2)}`,
		{ phase: 'Review', label: `merge:#${pr.number}`, schema: FINDINGS, effort: 'low' },
	)
	return merged ? merged.findings : found
}

// From the second round, the open threads are checked against the replies of the author, in parallel with the reviews.
function checkThreads(pr) {
	return agent(
		`You check the review threads of ${describe(pr)}. For each unresolved review thread (GraphQL \`reviewThreads\`), read the \
reply of the author and the code at the head of the branch. Resolve the thread (\`resolveReviewThread\`) when the fix resolves \
the finding or the reason to decline holds; otherwise leave it open, with a reply in English that says why. Do not change files \
and do not raise new findings. Count the threads left open, and among them the ones whose first comment starts with \`blocker:\`.`,
		{ phase: 'Review', label: `threads:#${pr.number}`, schema: THREADS, effort: 'low' },
	)
}

// One verifier per pull request checks each finding. A finding without a confirmed verdict is dropped.
async function verify(pr, findings) {
	const result = await agent(
		`You verify the findings of a review of ${describe(pr)}. Check each one against the code. Confirm a finding only when you \
can name the input or state that triggers it and check from the code that the stated result is the actual one. When unsure, do \
not confirm. Do not report other problems. Return one verdict per finding, with its index. ${READ_ONLY}\n\n${JSON.stringify(
			findings.map((f, index) => ({ index, ...f })),
			null,
			2,
		)}`,
		{ phase: 'Verify', label: `verify:#${pr.number}`, schema: VERDICTS },
	)
	const confirmed = new Set((result?.verdicts || []).filter((v) => v.confirmed).map((v) => v.index))
	const kept = findings.filter((finding, index) => {
		if (finding.foundBy) reviewed.push({ ...finding, kept: confirmed.has(index) })
		return confirmed.has(index)
	})
	if (!result) log(`#${pr.number}: the verifier did not return; every finding dropped`)
	log(`#${pr.number}: ${kept.length} of ${findings.length} findings kept`)
	return kept
}

function publish(pr, findings, round) {
	return agent(
		`Post one review on ${describe(pr)} with these findings, one inline comment each, at their file and line, on the head \
commit (\`gh pr view ${pr.number} --json headRefOid\`). Use \`gh api repos/{owner}/{repo}/pulls/${pr.number}/reviews\` with \
\`event: COMMENT\`: GitHub does not let the author request changes on their own pull request. The review body says "Review round \
${round}" and counts the findings per severity. Post each comment body as given.\n\n${JSON.stringify(findings, null, 2)}`,
		{ phase: 'Publish', label: `publish:#${pr.number}`, schema: PUBLISHED, effort: 'low' },
	)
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
function apply(fixes, resolve) {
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
		{ phase: 'Apply', label: 'apply', schema: APPLIED, isolation: 'worktree' },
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
			const [findings, threads] = await parallel([
				() => review(pr),
				() => (round === 1 ? { openThreads: 0, openBlockers: 0 } : checkThreads(pr)),
			])
			return { findings: findings || [], threads: threads || { openThreads: 1, openBlockers: 1 } }
		},
		async (r, pr) => ({ ...r, findings: r.findings.length ? await verify(pr, r.findings) : [] }),
		async (r, pr) => {
			if (!r.findings.length) return { ...r, published: true }
			return { ...r, published: Boolean(await publish(pr, r.findings, round)) }
		},
	)

	prs.forEach((pr, i) => {
		if (!results[i]?.published) handBack.push(`#${pr.number}: the review of round ${round} was not published`)
	})
	if (handBack.length) break

	// A round that raised a blocker, or left a blocker thread open, calls another round.
	const blockers = results.reduce(
		(n, r) => n + r.findings.filter((f) => f.severity === 'blocker').length + r.threads.openBlockers,
		0,
	)
	const open = results.reduce((n, r) => n + r.findings.length + r.threads.openThreads, 0)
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
			results[i].findings.length || results[i].threads.openThreads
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

	const applied = await apply(fixes, !blockers)
	if (!applied || applied.problem || !applied.pushed) {
		handBack.push(`Round ${round}: ${applied?.problem || 'the fix commits were not applied'}`)
		break
	}
	clean = !blockers
}

// --- Merge

const reviewers = reviewerStats()
for (const r of reviewers) log(`Reviewer ${r.reviewer}: ${r.kept} of ${r.raised} kept, ${r.keptAlone} alone, missed ${JSON.stringify(r.missedByPass)}`)
if (!clean || handBack.length) return { merged: false, handBack, reviewers }
if (!MERGE) return { merged: false, handBack: ['Every thread is resolved; merge skipped (merge: false)'], reviewers }

const merged = await agent(
	`Merge ${prs.map(describe).join(', ')}, following the "Merging" section of docs/conventions/commits-and-branches.md. \
Check first that no review thread is unresolved. ${
		stack.isStack
			? '`gh stack rebase && gh stack push`, wait for the checks of every pull request (`gh pr checks <n> --watch`), then `gh stack merge ' +
				prs[prs.length - 1].number +
				' --yes --squash`.'
			: '`git rebase origin/main && git push --force-with-lease`, wait for the checks (`gh pr checks <n> --watch`), then `gh pr merge <n> --squash`.'
	} Do not bypass a check or the ruleset. When a check fails, do not merge: report it.`,
	{ phase: 'Merge', label: 'merge', schema: MERGED },
)
return {
	merged: Boolean(merged?.merged),
	details: merged?.details,
	handBack: merged?.merged ? [] : [merged?.details || 'merge agent did not return'],
	reviewers,
}

export const meta = {
	name: 'review-stack',
	description:
		'Run the review rounds of docs/conventions/code-review.md on a pull request or a stack, until it is ready to merge; the merge stays manual',
	whenToUse:
		'A pull request or a stack is ready for review. Args: { prs?: number[] (bottom to top, defaults to the checked out stack or pull request)}',
	phases: [
		{ title: 'Discover', detail: 'pull requests, branches and bases, bottom to top' },
		{ title: 'Review', detail: 'one Fable reviewer per pull request; from the second round, on what the previous round changed only' },
		{ title: 'Submit review', detail: 'one agent per stack: duplicates, verification, layer of each fix, publication, open threads' },
		{ title: 'Fix', detail: 'one agent per stack, in one worktree: layers bottom to top, then one push and the replies' },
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
		pr: { type: 'integer', description: 'Set by the workflow: the pull request whose review raised it' },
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
const SUBMITTED = {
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
					target: { type: ['integer', 'null'], description: 'Pull request whose layer the fix belongs to, when confirmed' },
					reason: { type: 'string', description: 'The input or state you checked, and what the code actually does' },
				},
				required: ['index', 'confirmed', 'reason'],
			},
		},
		reviews: {
			type: 'array',
			description: 'One entry per pull request you posted a review on',
			items: {
				type: 'object',
				properties: {
					pr: { type: 'integer' },
					url: { type: 'string' },
					posted: { type: 'integer', description: 'Findings posted, one inline comment each' },
				},
				required: ['pr', 'url', 'posted'],
			},
		},
		threads: {
			type: 'array',
			description: 'Every review thread that was unresolved when you started',
			items: {
				type: 'object',
				properties: {
					id: { type: 'string' },
					pr: { type: 'integer' },
					blocker: { type: 'boolean', description: 'Its first comment starts with blocker:' },
					resolved: { type: 'boolean', description: 'You resolved it' },
				},
				required: ['id', 'pr', 'blocker', 'resolved'],
			},
		},
	},
	required: ['verdicts', 'reviews', 'threads'],
}
const FIXED = {
	type: 'object',
	properties: {
		layers: {
			type: 'array',
			description: 'Every pull request, bottom to top, with the SHA of its fix commit of this round as pushed',
			items: {
				type: 'object',
				properties: {
					pr: { type: 'integer' },
					fixCommit: { type: ['string', 'null'] },
					rangeDiff: {
						type: ['string', 'null'],
						description:
							'When you resolved a rebase conflict in this layer, the arguments of `git range-diff` that show it, ' +
							'`<recorded SHA of its base>..<recorded SHA of this branch> <new head of its base>..<new head of this branch>`; null otherwise',
					},
				},
				required: ['pr', 'fixCommit', 'rangeDiff'],
			},
		},
		pushed: { type: 'boolean', description: 'Every changed layer is pushed, or nothing changed' },
		needsAuthor: {
			type: 'array',
			description: 'Threads that need a product decision you cannot take: you did not reply to them',
			items: {
				type: 'object',
				properties: { pr: { type: 'integer' }, commentId: { type: 'integer' }, question: { type: 'string' } },
				required: ['pr', 'commentId', 'question'],
			},
		},
		problem: {
			type: 'string',
			description: 'Empty when the round is answered on GitHub and the worktree removed; names the branches kept when a push failed',
		},
	},
	required: ['layers', 'pushed', 'needsAuthor', 'problem'],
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
	{ phase: 'Discover', label: 'discover', schema: STACK, effort: 'low', model: 'haiku' },
)
if (!stack || stack.problem || !stack.prs.length) {
	return { handBack: stack?.problem || 'No pull request found' }
}
const prs = stack.prs
log(`Reviewing ${prs.map((pr) => `#${pr.number}`).join(' <- ')}`)

const layers = prs.map((pr, i) => `${i + 1}. ${describe(pr)}`).join('\n')

// --- Steps

// The author writes the code on Opus; the reviewers run on other models, so that they do not share its blind spots.
const AUTHOR_MODEL = 'opus'
// One reviewer on Fable: a second one on Sonnet found nothing that Fable missed, on #451 and #453 (#454).
// The list keeps the per-reviewer statistics, in case another reviewer comes back.
const PASSES = ['structure and organization', 'bugs and edge cases', 'performance', 'readability and maintainability', 'adherence to the conventions']
const REVIEWERS = [{ model: 'fable', passes: PASSES }]

// Round 1 reviews the whole pull request. From the second round, the reviewers read only what the previous round changed in
// the layer: its fix commit, and the resolution of a rebase conflict, which lands in the commits of the layer, not in its fix
// commit. The rest was reviewed already, and reading it again raises new suggestions on code that did not change.
async function review(pr, changes, round) {
	const read = [
		changes?.fixCommit && `its fix commit of the previous round (\`git show ${changes.fixCommit}\`)`,
		changes?.rangeDiff && `how the previous round resolved a conflict when it rebased the layer (\`git range-diff ${changes.rangeDiff}\`)`,
	].filter(Boolean)
	const scope = read.length
		? `Review only ${read.join(' and ')}, in the context of the pull request: does each change do what it claims, and does it \
add a problem?`
		: `Review its diff (\`gh pr diff ${pr.number}\`).`
	const run = (reviewer, i, attempt) =>
		agent(
			`You are reviewer ${i + 1} of ${REVIEWERS.length} of ${describe(pr)}. ${scope} Go through every pass of the "Passes" section of \
docs/conventions/code-review.md, in this order: ${reviewer.passes.join(', ')}. Give the last pass the same attention as the first. \
Read the surrounding code where you need it. Report only findings that follow the "Comments" section: a line of the head of the \
pull request inside a hunk of its diff, a concrete case, a severity. Do not raise what CI checks, nor a problem that already has \
a review thread on the pull request (GraphQL \`reviewThreads\`). ${READ_ONLY}`,
			{ phase: 'Review', label: `review:r${round}:#${pr.number}:${i + 1}:${reviewer.model}${attempt ? ':retry' : ''}`, schema: FINDINGS, model: reviewer.model },
		)
	// A reviewer that does not return runs once more: the next rounds read only the fix commits, so they do not make up for it
	const reviews = await parallel(REVIEWERS.map((reviewer, i) => async () => (await run(reviewer, i, 0)) || run(reviewer, i, 1)))
	const found = reviews.flatMap((r, i) =>
		(r?.findings || []).map((f) => ({ ...f, pr: pr.number, foundBy: [`${i + 1}:${REVIEWERS[i].model}`] })),
	)
	const missing = REVIEWERS.filter((_, i) => !reviews[i]).map((reviewer) => reviewer.model)
	return { pr: pr.number, found, missing }
}

// One agent per stack sees the findings of every layer and every open thread. It removes the duplicates across layers, checks
// each finding, chooses the layer where its fix belongs, publishes, and settles the open threads (docs/conventions/code-review.md#rounds).
async function submitReview(findings, round) {
	const result = await agent(
		`You submit the review of round ${round} of this stack, bottom to top:\n${layers}\n
1. List the unresolved review threads of every pull request (GraphQL \`reviewThreads\`, with the id, the path, the line and every \
comment).
2. When several findings describe the same problem, also across pull requests, choose one of them, the clearer with the higher \
severity, and set duplicateOf on the others to its index. When a finding raises again the problem of an open thread, set thread \
to the id of that thread.
3. Check each finding that is not a duplicate against the code. Confirm a finding only when you can name the input or state that \
triggers it and check from the code that the stated result is the actual one. When unsure, do not confirm. Do not report other \
problems.
4. For each confirmed finding, set target to the pull request whose layer the fix belongs to: the lowest layer that introduced \
the code at fault, which is not always the layer whose review raised it.
5. Post one review per pull request with the confirmed findings that have no thread, each as an inline comment, so that it gets a \
thread the author answers. The line of a finding is a line of the head of the pull request whose review raised it. For a finding \
whose target is another pull request, find the line of the same code at the head of the target branch \
(\`git show origin/<target branch>:<path>\`) and post it there when that line is in the diff of the target; otherwise post it on \
the pull request whose review raised it, at its own line, with the body followed by the line "The fix belongs to #<target>.". Use \
\`gh api repos/{owner}/{repo}/pulls/<n>/reviews\` with \`event: COMMENT\` on its head commit: GitHub does not let the author \
request changes on their own pull request. The body says "Review round ${round}" and counts the findings per \
severity. Post each body as given.
6. For each open thread, read the reply of the author and the code at the head of its branch. When the author has not replied \
in it, leave it open, do not reply in it, and do not resolve it. When the fix resolves the finding or the reason to decline \
holds, and no finding you confirmed has its id, resolve it (\`resolveReviewThread\`). Otherwise leave it open and reply in it \
(\`addPullRequestReviewThreadReply\`) with what is still wrong, or with the body of the confirmed finding that has its id.\n
Do not change the working tree and do not check out a branch: read files with \`git show origin/<branch>:<path>\` after \
\`git fetch origin\`.\n\nFindings, each with the pull request whose review raised it:\n${JSON.stringify(
			findings.map((f, index) => ({ index, ...f })),
			null,
			2,
		)}`,
		{ phase: 'Submit review', label: `submit-review:r${round}`, schema: SUBMITTED },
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
	// One finding per group of duplicates, raised by every reviewer of the group, posted on the layer of its fix
	const groups = findings
		.map((finding, index) => ({
			...finding,
			foundBy: foundBy.get(index) || finding.foundBy,
			kept: confirmed(index),
			thread: verdicts.get(index)?.thread || null,
			target: verdicts.get(index)?.target || finding.pr,
		}))
		.filter((_, index) => primary(index) === index)
	reviewed.push(...groups)
	// A confirmed finding on an open thread is a reply in that thread, not a new comment
	const kept = groups.filter((f) => f.kept && !f.thread)
	const points = groups.filter((f) => f.kept && f.thread)
	const open = (result?.threads || []).filter((t) => !t.resolved)
	const openBlockers = open.filter((t) => t.blocker || points.some((f) => f.thread === t.id && f.severity === 'blocker')).length
	const posted = (result?.reviews || []).reduce((n, r) => n + r.posted, 0)
	// No result is not a clean review: the round hands back to the author
	const published = Boolean(result) && posted === kept.length
	const moved = kept.filter((f) => f.target !== f.pr).length
	log(`Round ${round}: ${kept.length} of ${findings.length} findings kept, ${moved} moved to another layer, ${open.length} threads open`)
	const bySeverity = (list) => Object.fromEntries(['blocker', 'suggestion', 'question'].map((s) => [s, list.filter((f) => f.severity === s).length]))
	return {
		published,
		// The findings of the round, for the summary posted on the pull requests (docs/conventions/code-review.md#run-by-the-local-agent)
		stats: {
			raised: findings.length,
			duplicates: findings.length - groups.length,
			kept: bySeverity([...kept, ...points]),
			moved,
			threadsResolved: (result?.threads || []).filter((t) => t.resolved).length,
			threadsOpen: open.length,
		},
		blockers: kept.filter((f) => f.severity === 'blocker').length + openBlockers,
		toAnswer: kept.length + open.length,
		touched: new Set([...kept.flatMap((f) => [f.target, f.pr]), ...open.map((t) => t.pr)]),
	}
}

// One author per stack answers the round, layer by layer, in one worktree of its own: it sees a conflict when it creates it, and
// tests each layer on its real base. Then one command pushes, replies, and removes the worktree, which a worktree of the harness
// would leave behind with the commits.
// The worktree and the branches are named after the run, so that runs on other stacks in parallel (deliver) keep theirs.
// `setup` copies the git-ignored local configs of the main checkout and installs the dependencies, with the script of an up-to-date
// origin/main: a branch under review may not hold it yet. Until origin/main holds the script, the agent installs the dependencies only.
// The script runs from a variable, where `bash <(git show …)` would run an empty script and return 0 when it is missing.
const setup =
	'if script=$(git show origin/main:.claude/skills/worktree/worktree.sh 2>/dev/null); then bash -c "$script" worktree.sh setup; else bun install --frozen-lockfile; fi'

function fix(round, touched, resolve) {
	const wt = `.claude/worktrees/fix-${prs[0].number}-r${round}`
	const prefix = `review/${prs[0].number}-r${round}`
	return agent(
		`You are the author of this stack, bottom to top:\n${layers}\n
Pull requests with threads to answer in this round: ${[...touched].map((n) => `#${n}`).join(', ')}.\n
Start every command with \`cd ${wt} &&\`, except the first one, which also removes a worktree left by a stopped run: \
\`git worktree remove --force ${wt} 2>/dev/null; git fetch origin && git worktree add --detach ${wt} origin/${prs[0].branch} && \
cd ${wt}\`. Record the SHA of \`origin/<branch>\` of every pull request, and of \`origin/${prs[0].base}\`. List the unresolved \
review threads of every pull request (GraphQL \`reviewThreads\`): a thread is answered in the layer its comment names ("The fix belongs to #<n>."), otherwise in its own.\n
For each pull request, bottom to top:
1. \`git switch -C ${prefix}/<branch> origin/<branch> && ${setup}\`. Rebase the bottom layer on its base \
(\`git rebase origin/${prs[0].base}\`), as docs/conventions/commits-and-branches.md#commits-on-a-branch requires before a push. \
Rebase every other layer on the layer below when that one changed in this round, by its fix or by a rebase: \
\`git rebase --onto ${prefix}/<branch below> <recorded SHA of the branch below>\`. Resolve a conflict there, with the context of \
both layers. When you cannot resolve a conflict, stop: change no other layer and push nothing.
2. Answer each thread of this layer: fix a blocker; fix a suggestion or decline it with a reason; answer a question. Keep each fix \
in this layer. Use needsAuthor only for a product decision you cannot take, and do not reply to that thread.
3. Commit every fix of the layer in one commit, \`fix: address review round ${round}\` (with the scope of the pull request \
title), after the type-check, the tests and \`bunx biome check --write\` pass on the workspaces you touched.\n
When every layer is done, in one command: push every branch that changed with one atomic push, so that GitHub gets all the \
layers or none (\`git push --atomic --force-with-lease=<branch>:<recorded SHA> ... origin ${prefix}/<branch>:<branch> ...\`), \
then, chained with \`&&\` so that nothing is posted when the push fails, reply in English to each comment you answered \
(\`gh api repos/{owner}/{repo}/pulls/<n>/comments/<commentId>/replies\`, with <n> the pull request of the thread; a fixed \
comment names its fix commit)${resolve ? ', and resolve every thread you replied to (`resolveReviewThread`)' : ''}.\n
In every case, end with \`cd - && git worktree remove --force ${wt}\`. Delete the branches of this run (\`git for-each-ref \
--format='%(refname:short)' refs/heads/${prefix}/ | xargs -r git branch -D\`) only when the push succeeded. When a changed layer \
is not pushed, because of a rebase conflict or a failed push, keep these branches, so that the fixes stay, and name them in problem.\n
Return the fix commit of each layer as pushed. Set problem when a rebase, the push, a reply or the cleanup fails.`,
		{ phase: 'Fix', label: `fix:r${round}`, schema: FIXED, model: AUTHOR_MODEL },
	)
}

// --- Rounds

const handBack = []
const reviewed = [] // every finding of every round, with the reviewers that raised it and the verdict of Submit review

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
const rounds = [] // what each round found and did: the findings of the summary
let changed = new Map() // what the previous round changed in each layer: its fix commit, its conflict resolution

for (let round = 1; round <= MAX_ROUNDS && !clean; round++) {
	log(`Round ${round}`)
	// From the second round, a layer that the previous round did not change gets no reviewer
	const reviewedPrs = round === 1 ? prs : prs.filter((pr) => changed.has(pr.number))
	const results = (await parallel(reviewedPrs.map((pr) => () => review(pr, changed.get(pr.number), round)))).map(
		(r, i) => r || { pr: reviewedPrs[i].number, found: [], missing: REVIEWERS.map((reviewer) => reviewer.model) },
	)
	// Without its review, a pull request with no finding is not a clean one
	const unread = results.filter((r) => r.missing.length)
	if (unread.length) {
		for (const r of unread) handBack.push(`Round ${round}: #${r.pr} was not reviewed by ${r.missing.join(' and ')}`)
		break
	}
	const submitted = await submitReview(results.flatMap((r) => r.found), round)
	const summary = { round, reviewed: reviewedPrs.map((pr) => pr.number), ...submitted.stats, fixed: [] }
	rounds.push(summary)
	if (!submitted.published) {
		handBack.push(`Round ${round}: the review was not published`)
		break
	}

	// A round that raised a blocker, or left a blocker thread open, calls another round
	log(`Round ${round}: ${submitted.blockers} blockers, ${submitted.toAnswer} threads to answer`)
	if (submitted.blockers && round === MAX_ROUNDS) {
		handBack.push(`A blocker remains after round ${MAX_ROUNDS}`)
		break
	}
	if (!submitted.toAnswer) {
		clean = true
		break
	}

	const fixed = await fix(round, submitted.touched, !submitted.blockers)
	if (!fixed) {
		handBack.push(`Round ${round}: the fix agent did not return`)
		break
	}
	for (const q of fixed.needsAuthor) handBack.push(`#${q.pr}, comment ${q.commentId}: ${q.question}`)
	if (fixed.problem || !fixed.pushed) handBack.push(`Round ${round}: ${fixed.problem || 'the fixes were not pushed'}`)
	if (handBack.length) break
	changed = new Map(fixed.layers.filter((l) => l.fixCommit || l.rangeDiff).map((l) => [l.pr, l]))
	summary.fixed = [...changed.keys()]
	clean = !submitted.blockers
}

// --- Result: the merge stays manual. The author merges on GitHub, or asks the agent to (docs/conventions/code-review.md#rounds).

const reviewers = reviewerStats()
for (const r of reviewers) log(`Reviewer ${r.reviewer}: ${r.kept} of ${r.raised} kept, ${r.keptAlone} alone, missed ${JSON.stringify(r.missedByPass)}`)
return { ready: clean && !handBack.length, handBack, prs: prs.map((pr) => pr.number), rounds, reviewers }

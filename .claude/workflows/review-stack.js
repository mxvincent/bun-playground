export const meta = {
	name: 'review-stack',
	description:
		'Run the review rounds of docs/conventions/code-review.md on a pull request or a stack, locally, then publish them; the merge stays manual',
	whenToUse:
		'A pull request, a stack or committed branches are ready for review. Args: { prs?: number[] (bottom to top, defaults to the checked out stack or pull request), layers?: { issue: number, branch: string }[] (local branches without a pull request, bottom to top: the pull requests are opened at the end) }',
	phases: [
		{ title: 'Discover', detail: 'pull requests or local branches, bases, bottom to top' },
		{ title: 'Prepare', detail: 'branches of the run, rebased on an up-to-date main' },
		{ title: 'Review', detail: 'one Fable reviewer per layer; from the second round, on what the previous round changed only' },
		{ title: 'Verify', detail: 'one agent per stack: duplicates, verification, layer of each fix, open threads; nothing posted' },
		{ title: 'Fix', detail: 'one agent per stack, in one worktree: layers bottom to top, committed locally' },
		{ title: 'Publish', detail: 'one push, the pull requests opened, then the rounds replayed on their commits' },
	],
}

// The rounds run locally (docs/adr/0001-review-rounds-run-locally.md): the findings, the answers and the resolutions are kept
// in a ledger, below, and the commits in the branches of the run. GitHub gets everything at the end, in one push and one replay.

const MAX_ROUNDS = 3

const SEVERITY = { type: 'string', enum: ['blocker', 'suggestion', 'question'] }
const FINDING = {
	type: 'object',
	properties: {
		file: { type: 'string', description: 'Path from the repository root' },
		line: { type: 'integer', description: 'Line of the file at the head of the layer, inside a hunk of its diff' },
		severity: SEVERITY,
		pass: { type: 'string', enum: ['structure', 'bugs', 'performance', 'readability', 'conventions'] },
		title: { type: 'string', description: 'One line' },
		body: {
			type: 'string',
			description: 'The comment to post, in English, starting with the severity prefix, with the concrete case',
		},
		foundBy: { type: 'array', items: { type: 'string' }, description: 'Set by the workflow: the reviewers that raised it' },
		layer: { type: 'string', description: 'Set by the workflow: the branch whose review raised it' },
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
		problem: { type: 'string', description: 'Empty when the flow can start' },
		layers: {
			type: 'array',
			description: 'Bottom to top',
			items: {
				type: 'object',
				properties: {
					pr: { type: ['integer', 'null'] },
					issue: { type: ['integer', 'null'] },
					branch: { type: 'string' },
					base: { type: 'string' },
				},
				required: ['pr', 'issue', 'branch', 'base'],
			},
		},
		threads: {
			type: 'array',
			description: 'The unresolved review threads already on the pull requests, as context for the reviewers',
			items: {
				type: 'object',
				properties: { branch: { type: 'string' }, path: { type: 'string' }, line: { type: ['integer', 'null'] }, body: { type: 'string' } },
				required: ['branch', 'path', 'line', 'body'],
			},
		},
	},
	required: ['problem', 'layers', 'threads'],
}
const HEADS = {
	type: 'array',
	description: 'Every layer, bottom to top',
	items: {
		type: 'object',
		properties: {
			branch: { type: 'string', description: 'The branch of the layer, without the prefix of the run' },
			head: { type: 'string', description: 'SHA of the branch of the run' },
			commits: { type: 'integer', description: 'Commits of the layer: `git rev-list --count <base of the run>..<branch of the run>`' },
		},
		required: ['branch', 'head', 'commits'],
	},
}
const PREPARED = {
	type: 'object',
	properties: {
		heads: HEADS,
		remote: {
			type: 'array',
			description: 'SHA of `origin/<branch>` of every layer, null when the branch is not on origin',
			items: { type: 'object', properties: { branch: { type: 'string' }, sha: { type: ['string', 'null'] } }, required: ['branch', 'sha'] },
		},
		local: {
			type: 'array',
			description: 'SHA of the local branch `<branch>` of every layer, null when there is none',
			items: { type: 'object', properties: { branch: { type: 'string' }, sha: { type: ['string', 'null'] } }, required: ['branch', 'sha'] },
		},
		problem: { type: 'string', description: 'Empty when every branch of the run is ready' },
	},
	required: ['heads', 'remote', 'local', 'problem'],
}
const VERIFIED = {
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
					target: { type: ['string', 'null'], description: 'Branch of the layer the fix belongs to, when confirmed' },
					postOn: { type: ['string', 'null'], description: 'Branch of the layer the comment goes on, when confirmed' },
					line: { type: ['integer', 'null'], description: 'Line of the comment at the head of postOn, when confirmed' },
					reason: { type: 'string', description: 'The input or state you checked, and what the code actually does' },
				},
				required: ['index', 'confirmed', 'reason'],
			},
		},
		threads: {
			type: 'array',
			description: 'One decision per open thread',
			items: {
				type: 'object',
				properties: {
					id: { type: 'string' },
					resolve: { type: 'boolean', description: 'The fix resolves the finding, or the reason to decline holds' },
					reply: { type: ['string', 'null'], description: 'When not resolved: what is still wrong, in English' },
				},
				required: ['id', 'resolve', 'reply'],
			},
		},
	},
	required: ['verdicts', 'threads'],
}
const FIXED = {
	type: 'object',
	properties: {
		layers: {
			type: 'array',
			description: 'Every layer, bottom to top, as committed in this round',
			items: {
				type: 'object',
				properties: {
					branch: { type: 'string', description: 'The branch of the layer, without the prefix of the run' },
					fixCommit: { type: ['string', 'null'] },
					rangeDiff: {
						type: ['string', 'null'],
						description:
							'When you resolved a rebase conflict in this layer, the arguments of `git range-diff` that show it, ' +
							'`<recorded head of its base>..<recorded head of this layer> <new head of its base>..<new head of this layer>`; null otherwise',
					},
					head: { type: 'string' },
					commits: { type: 'integer' },
				},
				required: ['branch', 'fixCommit', 'rangeDiff', 'head', 'commits'],
			},
		},
		answers: {
			type: 'array',
			description: 'One answer per thread you answered',
			items: {
				type: 'object',
				properties: {
					thread: { type: 'string' },
					reply: { type: 'string', description: 'The reply, in English, without the SHA of the fix commit' },
					fixed: { type: 'boolean', description: 'The fix commit of its layer answers it' },
				},
				required: ['thread', 'reply', 'fixed'],
			},
		},
		needsAuthor: {
			type: 'array',
			description: 'Threads that need a product decision you cannot take: you did not answer them',
			items: {
				type: 'object',
				properties: { thread: { type: 'string' }, question: { type: 'string' } },
				required: ['thread', 'question'],
			},
		},
		problem: {
			type: 'string',
			description: 'Empty when the branches of the run hold the round and the worktree is removed; names the branches kept otherwise',
		},
	},
	required: ['layers', 'answers', 'needsAuthor', 'problem'],
}
const PUSHED = {
	type: 'object',
	properties: {
		layers: {
			type: 'array',
			description: 'Every layer, bottom to top, as pushed',
			items: {
				type: 'object',
				properties: {
					branch: { type: 'string' },
					pr: { type: ['integer', 'null'] },
					commits: { type: 'array', items: { type: 'string' }, description: '`git rev-list --reverse <base>..<branch>`, oldest first' },
				},
				required: ['branch', 'pr', 'commits'],
			},
		},
		pushed: { type: 'boolean', description: 'The atomic push succeeded' },
		stale: {
			type: 'array',
			description: 'Local branches left behind what was pushed, each with the reason',
			items: { type: 'string' },
		},
		problem: { type: 'string', description: 'Empty when every layer is pushed, every pull request is open and every step after the push succeeded' },
	},
	required: ['layers', 'pushed', 'stale', 'problem'],
}
const REPLAYED = {
	type: 'object',
	properties: {
		reviews: {
			type: 'array',
			items: {
				type: 'object',
				properties: { pr: { type: 'integer' }, round: { type: 'integer' }, url: { type: 'string' }, comments: { type: 'integer' } },
				required: ['pr', 'round', 'url', 'comments'],
			},
		},
		moved: {
			type: 'array',
			description: 'Comments GitHub refused on their commit, posted on the head instead',
			items: { type: 'object', properties: { thread: { type: 'string' }, reason: { type: 'string' } }, required: ['thread', 'reason'] },
		},
		checks: {
			type: 'array',
			items: { type: 'object', properties: { pr: { type: 'integer' }, green: { type: 'boolean' } }, required: ['pr', 'green'] },
		},
		problem: { type: 'string', description: 'Empty when every step is posted' },
	},
	required: ['reviews', 'moved', 'checks', 'problem'],
}

// --- Discover

phase('Discover')
const stack = await agent(
	args?.layers?.length
		? `These local branches have no pull request yet, bottom to top: ${JSON.stringify(args.layers)}. Give each with pr null, its \
issue, and its base: \`main\` for the first, the branch below for the others. Set problem when a branch does not exist locally \
(\`git rev-parse --verify <branch>\`), or when a branch is not based on the one below (\`git merge-base --is-ancestor <below> \
<branch>\`). threads is empty.`
		: `Find the pull requests to review, bottom to top. ${
				args?.prs?.length
					? `They are ${args.prs.map((n) => `#${n}`).join(', ')}, in that order.`
					: 'Take the stack of the checked out branch (`gh stack view --json`), or its pull request when it is not in a stack.'
			} For each, give its number as pr, its issue (\`Closes #<n>\` in its body, or null), its head branch and its base branch \
(\`gh pr view <n> --json number,headRefName,baseRefName,state,body\`). Set problem when a pull request is not open, when the base \
of the first one is not \`main\` (the pull requests below it belong to the run), or when the base of another one is not the branch \
of the pull request below it. In threads, list \
the unresolved review threads of every pull request (GraphQL \`reviewThreads\`), with the first comment as body.`,
	{ phase: 'Discover', label: 'discover', schema: STACK, effort: 'low', model: 'haiku' },
)
if (!stack || stack.problem || !stack.layers.length) {
	return { ready: false, handBack: [stack?.problem || 'No pull request found'] }
}
// The run rebases the bottom layer on origin/main: a bottom layer on another branch would take the commits of that branch with it
if (stack.layers[0].base !== 'main') {
	return { ready: false, handBack: [`\`${stack.layers[0].branch}\` is based on \`${stack.layers[0].base}\`: start the run from the bottom of the stack`] }
}
const branches = stack.layers.map((l) => l.branch)
const isNew = Boolean(args?.layers?.length)
log(`Reviewing ${branches.join(' <- ')}`)

const describe = (l) => `\`${l.branch}\`${l.pr ? ` (#${l.pr})` : ''}${l.issue ? `, issue #${l.issue}` : ''}`
const layerList = stack.layers.map((l, i) => `${i + 1}. ${describe(l)}`).join('\n')
// The branches of the run hold the commits of the rounds until the push: refs/heads/<prefix>/<branch>
const prefix = `review/${branches[0]}`
const run = (branch) => `${prefix}/${branch}`
// The base of a layer in the run: origin/main for the bottom one, the branch of the run below for the others
const baseOf = (i) => (i === 0 ? 'origin/main' : run(branches[i - 1]))
// An agent may name a layer by its branch of the run, or of the round: the ledger keys it by its own branch
const layerOf = (name) => branches.find((b) => name === b || name.endsWith(`/${b}`)) || name
const runBases = branches.map((b, i) => `\`${run(b)}\` on \`${baseOf(i)}\``).join(', ')
// `setup` copies the git-ignored local configs of the main checkout and installs the dependencies, with the script of an up-to-date
// origin/main: a branch under review may not hold it yet. Until origin/main holds the script, the agent installs the dependencies only.
// The script runs from a variable, where `bash <(git show …)` would run an empty script and return 0 when it is missing.
const setup =
	'if script=$(git show origin/main:.claude/skills/worktree/worktree.sh 2>/dev/null); then bash -c "$script" worktree.sh setup; else bun install --frozen-lockfile; fi'
const READ_ONLY = `Do not change the working tree, do not check out a branch, and do not use GitHub: read files with \
\`git show <sha>:<path>\`.`

// --- Prepare: the branches of the run, rebased on an up-to-date main once, before round 1

phase('Prepare')
const prepareWt = `.claude/worktrees/prepare-${branches[0]}`
const prepared = await agent(
	`Prepare the branches of a local review run for this stack, bottom to top:\n${layerList}\n
Start every command with \`cd ${prepareWt} &&\`, except the first one: \`git fetch origin && git worktree add --detach \
${prepareWt} origin/main && cd ${prepareWt}\`. When a branch under \`refs/heads/${prefix}/\` already exists, a stopped run left \
it with its commits: set problem, naming them, and change nothing.\n
For each layer, bottom to top, create the branch of the run \`${run('<branch>')}\` from ${isNew ? 'the local branch `<branch>`' : '`origin/<branch>`'}. \
Rebase the bottom one on \`origin/main\`, and every other one on the branch of the run below: \
\`git switch ${run('<branch>')} && git rebase --onto ${run('<branch below>')} ${isNew ? '<branch below>' : 'origin/<branch below>'}\`. \
When you resolve a conflict, run \`${setup}\`, then the type-check and the tests of the workspaces it touches. When you cannot \
resolve it, set problem and delete the branches of the run.\n
Return, for each layer, the head of its branch of the run and its number of commits (${runBases}), and the SHA of \
\`origin/<branch>\`, null when the branch is not on origin, and the SHA of the local branch \`<branch>\`, null when there is none. End with \`cd - && git worktree remove --force ${prepareWt}\`, also \
when you set problem.`,
	{ phase: 'Prepare', label: 'prepare', schema: PREPARED, effort: 'low' },
)
if (!prepared || prepared.problem) {
	return { ready: false, handBack: [prepared?.problem || 'The prepare agent did not return'] }
}
// Head and number of commits of each layer: a comment goes on the commit the round read, found again after the push by its index
const heads = new Map(prepared.heads.map((h) => [layerOf(h.branch), { sha: h.head, commits: h.commits }]))
const remote = new Map(prepared.remote.map((r) => [layerOf(r.branch), r.sha]))
const local = new Map(prepared.local.map((r) => [layerOf(r.branch), r.sha]))
const unknown = branches.filter((b) => !heads.has(b))
if (unknown.length) {
	return { ready: false, handBack: [`Prepare gave no head for ${unknown.join(', ')}: the branches of the run are kept under ${prefix}/`] }
}

// --- Ledger: every thread of the run, with its conversation, in the order GitHub gets it at the end

const threads = [] // { id, round, layer, target, file, line, sha, index, severity, body, posts: [{ round, by, body, fix? }], resolved: { round, by } | null }
const open = () => threads.filter((t) => !t.resolved)
const conversation = (list) =>
	list.map(({ id, layer, target, file, line, sha, severity, body, posts }) => ({
		id,
		layer,
		target,
		file,
		line,
		commit: sha,
		severity,
		body,
		replies: posts.map((p) => ({ by: p.by, body: p.body })),
	}))

// --- Steps

// The author writes the code on Opus; the reviewers run on other models, so that they do not share its blind spots.
const AUTHOR_MODEL = 'opus'
// One reviewer on Fable: a second one on Sonnet found nothing that Fable missed, on #451 and #453 (#454).
// The list keeps the per-reviewer statistics, in case another reviewer comes back.
const PASSES = ['structure and organization', 'bugs and edge cases', 'performance', 'readability and maintainability', 'adherence to the conventions']
const REVIEWERS = [{ model: 'fable', passes: PASSES }]

// Round 1 reviews the whole layer. From the second round, the reviewers read only what the previous round changed in the layer:
// its fix commit, and the resolution of a rebase conflict, which lands in the commits of the layer, not in its fix commit. The
// rest was reviewed already, and reading it again raises new suggestions on code that did not change.
async function review(index, changes, round) {
	const layer = stack.layers[index]
	const head = heads.get(layer.branch).sha
	const read = [
		changes?.fixCommit && `its fix commit of the previous round (\`git show ${changes.fixCommit}\`)`,
		changes?.rangeDiff && `how the previous round resolved a conflict when it rebased the layer (\`git range-diff ${changes.rangeDiff}\`)`,
	].filter(Boolean)
	const base = index === 0 ? 'origin/main' : heads.get(branches[index - 1]).sha
	const scope = read.length
		? `Review only ${read.join(' and ')}, in the context of the layer: does each change do what it claims, and does it add a problem?`
		: `Review its diff (\`git diff ${base}...${head}\`).`
	const known = [
		...stack.threads.filter((t) => t.branch === layer.branch),
		...threads.filter((t) => t.layer === layer.branch).map((t) => ({ path: t.file, line: t.line, body: t.body })),
	]
	const attempt = (reviewer, i, retry) =>
		agent(
			`You are reviewer ${i + 1} of ${REVIEWERS.length} of the layer ${describe(layer)}, at commit \`${head}\`. ${scope} Go through \
every pass of the "Passes" section of docs/conventions/code-review.md, in this order: ${reviewer.passes.join(', ')}. Give the last \
pass the same attention as the first. Read the surrounding code where you need it. Report only findings that follow the \
"Comments" section: a line of \`${head}\` inside a hunk of the diff of the layer, a concrete case, a severity. Do not raise what \
CI checks, nor a problem that already has one of these threads: ${JSON.stringify(known)}. ${READ_ONLY}`,
			{
				phase: 'Review',
				label: `review:r${round}:${layer.branch}:${i + 1}:${reviewer.model}${retry ? ':retry' : ''}`,
				schema: FINDINGS,
				model: reviewer.model,
			},
		)
	// A reviewer that does not return runs once more: the next rounds read only the fix commits, so they do not make up for it
	const reviews = await parallel(REVIEWERS.map((reviewer, i) => async () => (await attempt(reviewer, i, false)) || attempt(reviewer, i, true)))
	const found = reviews.flatMap((r, i) =>
		(r?.findings || []).map((f) => ({ ...f, layer: layer.branch, foundBy: [`${i + 1}:${REVIEWERS[i].model}`] })),
	)
	const missing = REVIEWERS.filter((_, i) => !reviews[i]).map((reviewer) => reviewer.model)
	return { layer: layer.branch, found, missing }
}

// One agent per stack sees the findings of every layer and every open thread. It removes the duplicates across layers, checks
// each finding, chooses the layer where its fix belongs, and settles the open threads (docs/conventions/code-review.md#rounds).
// It posts nothing: the workflow writes its verdicts in the ledger.
async function verify(findings, round) {
	const headList = branches.map((b) => `\`${b}\`: \`${heads.get(b).sha}\``).join(', ')
	const result = await agent(
		`You verify the review of round ${round} of this stack, bottom to top:\n${layerList}\n
The head of each layer in this run: ${headList}.\n
1. When several findings describe the same problem, also across layers, choose one of them, the clearer with the higher severity, \
and set duplicateOf on the others to its index. When a finding raises again the problem of an open thread, set thread to the id \
of that thread.
2. Check each finding that is not a duplicate against the code. Confirm a finding only when you can name the input or state that \
triggers it and check from the code that the stated result is the actual one. When unsure, do not confirm. Do not report other \
problems.
3. For each confirmed finding, set target to the branch of the layer the fix belongs to: the lowest layer that introduced the code \
at fault, which is not always the layer whose review raised it. Set postOn and line: the target and the line of the same code at \
its head when that line is in the diff of the target layer; otherwise the layer whose review raised it, at its own line.
4. For each open thread, read the reply of the author and the code at the head of its layer. When the fix resolves the finding or \
the reason to decline holds, and no finding you confirmed has its id, set resolve. Otherwise set reply to what is still wrong, or \
to the body of the confirmed finding that has its id.\n
${READ_ONLY}\n\nOpen threads: ${JSON.stringify(conversation(open()), null, 2)}\n\nFindings, each with the layer whose review \
raised it:\n${JSON.stringify(
			findings.map((f, index) => ({ index, ...f })),
			null,
			2,
		)}`,
		{ phase: 'Verify', label: `verify:r${round}`, schema: VERIFIED },
	)
	if (!result) return null
	const verdicts = new Map(result.verdicts.map((v) => [v.index, v]))
	// The finding that carries the verdict of each finding: itself, or the one it duplicates
	const primary = (index) => {
		const target = verdicts.get(index)?.duplicateOf
		return Number.isInteger(target) && target !== index && verdicts.has(target) && !Number.isInteger(verdicts.get(target).duplicateOf)
			? target
			: index
	}
	const foundBy = new Map()
	findings.forEach((finding, index) => {
		const p = primary(index)
		foundBy.set(p, [...new Set([...(foundBy.get(p) || []), ...finding.foundBy])])
	})
	// One finding per group of duplicates, raised by every reviewer of the group
	const groups = findings
		.map((finding, index) => {
			const verdict = verdicts.get(index)
			return {
				...finding,
				foundBy: foundBy.get(index) || finding.foundBy,
				kept: Boolean(verdict?.confirmed) && branches.includes(layerOf(verdict.postOn || finding.layer)),
				thread: verdict?.thread || null,
				target: layerOf(verdict?.target || finding.layer),
				postOn: layerOf(verdict?.postOn || finding.layer),
				line: verdict?.line || finding.line,
			}
		})
		.filter((_, index) => primary(index) === index)
	reviewed.push(...groups)

	// The decisions on the open threads, before the new threads: GitHub gets them in this order
	const decisions = new Map(result.threads.map((d) => [d.id, d]))
	let resolved = 0
	for (const thread of open()) {
		const decision = decisions.get(thread.id)
		if (decision?.resolve) {
			thread.resolved = { round, by: 'reviewer' }
			resolved += 1
		} else if (decision?.reply) {
			thread.posts.push({ round, by: 'reviewer', body: decision.reply })
		}
	}
	// A confirmed finding on an open thread is a reply in that thread, not a new one. On a thread that does not exist or that is
	// resolved, it opens a new thread, so that no confirmed finding is lost.
	const openThread = (f) => (f.thread && threads.find((t) => t.id === f.thread && !t.resolved)) || null
	const points = groups.filter((f) => f.kept && openThread(f))
	for (const f of points) {
		const thread = openThread(f)
		if (!decisions.get(thread.id)?.reply) thread.posts.push({ round, by: 'reviewer', body: f.body })
		if (f.severity === 'blocker') thread.severity = 'blocker'
	}
	const kept = groups.filter((f) => f.kept && !openThread(f))
	kept.forEach((f, i) => {
		const at = heads.get(f.postOn)
		threads.push({
			id: `r${round}-${i + 1}`,
			round,
			layer: f.postOn,
			target: f.target,
			file: f.file,
			line: f.line,
			sha: at.sha,
			index: at.commits,
			severity: f.severity,
			body: f.body,
			posts: [],
			resolved: null,
		})
	})

	const moved = kept.filter((f) => f.target !== f.layer).length
	log(`Round ${round}: ${kept.length} of ${findings.length} findings kept, ${moved} moved to another layer, ${open().length} threads open`)
	const bySeverity = (list) => Object.fromEntries(['blocker', 'suggestion', 'question'].map((s) => [s, list.filter((f) => f.severity === s).length]))
	return {
		// The findings of the round, for the summary posted on the pull requests (docs/conventions/code-review.md#run-by-the-local-agent)
		stats: {
			raised: findings.length,
			duplicates: findings.length - groups.length,
			kept: bySeverity([...kept, ...points]),
			moved,
			threadsResolved: resolved,
			threadsOpen: open().length,
		},
		blockers: open().filter((t) => t.severity === 'blocker').length,
		toAnswer: open().length,
	}
}

// One author per stack answers the round, layer by layer, in one worktree of its own: it sees a conflict when it creates it, and
// tests each layer on its real base. It commits on branches of the round, and moves the branches of the run in one transaction,
// so that a failed round leaves the run as it was. Nothing is pushed.
function fix(round) {
	const wt = `.claude/worktrees/fix-${branches[0]}-r${round}`
	const tmp = (branch) => `${prefix}-r${round}/${branch}`
	return agent(
		`You are the author of this stack, bottom to top:\n${layerList}\n
Start every command with \`cd ${wt} &&\`, except the first one, which also removes a worktree left by a stopped run: \
\`git worktree remove --force ${wt} 2>/dev/null; git worktree add --detach ${wt} ${run(branches[0])} && cd ${wt}\`. Record the \
head of the branch of the run of every layer (${runBases}).\n
Each open thread below is answered in its target layer. For each layer, bottom to top:
1. \`git switch -C ${tmp('<branch>')} ${run('<branch>')} && ${setup}\`. When the layer below changed in this round, by its fix or by a \
rebase, rebase this one on it: \`git rebase --onto ${tmp('<branch below>')} <recorded head of the branch below>\`. Resolve a \
conflict there, with the context of both layers. When you cannot resolve a conflict, stop.
2. Answer each thread whose target is this layer: fix a blocker; fix a suggestion or decline it with a reason; answer a question. \
Keep each fix in this layer. Use needsAuthor only for a product decision you cannot take, and do not answer that thread.
3. Commit every fix of the layer in one commit, \`fix: address review round ${round}\` (with the scope of the layer), after the \
type-check, the tests and \`bunx biome check --write\` pass on the workspaces you touched.\n
When every layer is done, move every branch of the run that changed in one transaction: \`git update-ref --stdin\` with one line \
\`update refs/heads/${run('<branch>')} <new head> <recorded head>\` per layer. Then delete the branches of the round (\`git for-each-ref \
--format='%(refname:short)' refs/heads/${prefix}-r${round}/ | xargs -r git branch -D\`). When you stopped, do not move the branches \
of the run, keep the branches of the round, and name them in problem.\n
In every case, end with \`cd - && git worktree remove --force ${wt}\`. Push nothing and post nothing on GitHub: the replies go in \
answers, in English, without the SHA of the fix commit, which the workflow adds.\n
Return, for each layer, its fix commit of this round, its head and its number of commits (${runBases}).\n
Open threads: ${JSON.stringify(conversation(open()), null, 2)}`,
		{ phase: 'Fix', label: `fix:r${round}`, schema: FIXED, model: AUTHOR_MODEL },
	)
}

// --- Rounds

const handBack = []
const reviewed = [] // every finding of every round, with the reviewers that raised it and the verdict of Verify

// What each reviewer raised, what the verifier kept, and the kept findings it missed, per pass: the data to decide whether a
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
	phase('Review')
	log(`Round ${round}`)
	// From the second round, a layer that the previous round did not change gets no reviewer
	const indexes = branches.map((_, i) => i).filter((i) => round === 1 || changed.has(branches[i]))
	const results = (await parallel(indexes.map((i) => () => review(i, changed.get(branches[i]), round)))).map(
		(r, k) => r || { layer: branches[indexes[k]], found: [], missing: REVIEWERS.map((reviewer) => reviewer.model) },
	)
	// Without its review, a layer with no finding is not a clean one
	const unread = results.filter((r) => r.missing.length)
	if (unread.length) {
		for (const r of unread) handBack.push(`Round ${round}: \`${r.layer}\` was not reviewed by ${r.missing.join(' and ')}`)
		break
	}
	const verified = await verify(results.flatMap((r) => r.found), round)
	if (!verified) {
		handBack.push(`Round ${round}: the verify agent did not return`)
		break
	}
	const summary = { round, reviewed: indexes.map((i) => branches[i]), ...verified.stats, fixed: [] }
	rounds.push(summary)

	// A round that raised a blocker, or left a blocker thread open, calls another round
	log(`Round ${round}: ${verified.blockers} blockers, ${verified.toAnswer} threads to answer`)
	if (verified.blockers && round === MAX_ROUNDS) {
		handBack.push(`A blocker remains after round ${MAX_ROUNDS}`)
		break
	}
	if (!verified.toAnswer) {
		clean = true
		break
	}

	const fixed = await fix(round)
	if (!fixed) {
		handBack.push(`Round ${round}: the fix agent did not return`)
		break
	}
	if (fixed.problem) {
		handBack.push(`Round ${round}: ${fixed.problem}`)
		break
	}
	const fixCommits = new Map()
	const fixedLayers = fixed.layers.map((l) => ({ ...l, branch: layerOf(l.branch) }))
	for (const l of fixedLayers) {
		heads.set(l.branch, { sha: l.head, commits: l.commits })
		// The fix commit is the last commit of its layer: its index finds it again after the push
		if (l.fixCommit) fixCommits.set(l.branch, l.commits)
	}
	// The branches of the run hold the round from here, also when a thread goes back to the author
	changed = new Map(fixedLayers.filter((l) => l.fixCommit || l.rangeDiff).map((l) => [l.branch, l]))
	summary.fixed = [...changed.keys()]
	const toAnswer = open()
	const unanswered = new Set(fixed.needsAuthor.map((q) => q.thread))
	for (const q of fixed.needsAuthor) handBack.push(`Thread ${q.thread}: ${q.question}`)
	for (const a of fixed.answers) {
		const thread = toAnswer.find((t) => t.id === a.thread)
		if (!thread) log(`Round ${round}: the fix agent answered ${a.thread}, which is not an open thread`)
		if (!thread || unanswered.has(a.thread)) continue
		thread.posts.push({ round, by: 'author', body: a.reply, fix: a.fixed ? { layer: thread.target, index: fixCommits.get(thread.target) } : null })
		// Without a blocker, no round follows: the author resolves the threads they answered (docs/conventions/code-review.md#rounds)
		if (!verified.blockers) thread.resolved = { round, by: 'author' }
	}
	// A thread the fix agent neither answered nor handed back stays open on the pull request: the author answers it
	for (const t of toAnswer) {
		if (!unanswered.has(t.id) && !t.posts.some((p) => p.round === round && p.by === 'author')) {
			handBack.push(`Thread ${t.id} (\`${t.file}\`:${t.line}): the fix agent did not answer it`)
		}
	}
	if (handBack.length) break
	clean = !verified.blockers && !open().length
}

// --- Publish: one push, the pull requests opened, then the rounds replayed on the commits they read

phase('Publish')
const publishWt = `.claude/worktrees/publish-${branches[0]}`
const pushed = await agent(
	`Publish the local review run of this stack, bottom to top:\n${layerList}\n
Start every command with \`cd ${publishWt} &&\`, except the first one: \`git fetch origin && git worktree add --detach \
${publishWt} origin/main && cd ${publishWt}\`. The branches of the run are ${runBases}.
1. When \`origin/main\` moved past the base of the bottom one (\`git merge-base --is-ancestor origin/main ${run(branches[0])}\` fails), \
rebase the bottom one on \`origin/main\` and each other one on the branch of the run below, as \
docs/conventions/commits-and-branches.md#commits-on-a-branch requires before a push. When you resolve a conflict, run \`${setup}\`, \
then the type-check and the tests of the workspaces it touches. When you cannot resolve it, set problem and push nothing.
2. Push every layer in one atomic push, so that GitHub gets all the layers or none: \`git push --atomic \
${branches.map((b) => `--force-with-lease=${b}:${remote.get(b) || ''}`).join(' ')} origin ${branches.map((b) => `${run(b)}:${b}`).join(' ')}\`.
3. Point each local branch at what was pushed, only when every commit of it is in the run: ${
	isNew
		? 'the run started from the local branch, so it must still be at its SHA of the start'
		: 'the run started from `origin/<branch>`, so the local branch must still be at its SHA of the start, and that SHA must be an \
ancestor of the `origin/<branch>` of the start (`git merge-base --is-ancestor <local SHA> <origin SHA>`)'
} (${branches
	.map((b) => `\`${b}\` at ${local.get(b) ? `\`${local.get(b)}\`` : 'none'}${isNew ? '' : `, origin at ${remote.get(b) ? `\`${remote.get(b)}\`` : 'none'}`}`)
	.join('; ')}): \`git branch -f <branch> ${run('<branch>')}\`, or, when a worktree has it checked out (\`git worktree list\`), \
\`git -C <that worktree> reset --hard ${run('<branch>')}\` when \`git -C <that worktree> status --porcelain\` is empty. List in stale \
every local branch you leave behind (it moved since, it has commits the run does not hold, or its worktree has changes), with the \
reason; it is not a problem. A branch that does not exist stays so.
${
	isNew
		? `4. Open the pull requests, \
following the "Pull requests" section of docs/conventions/commits-and-branches.md: ${
				branches.length > 1
					? '`gh stack init <branches, bottom to top>` adopts the branches, then `gh stack submit --auto --open`.'
					: '`gh pr create --fill-first --base main --head <branch>`.'
			} On each pull request: assign \`@me\`, add the labels of its issue, and check that the body starts with \`Closes #<issue>\` \
and explains why, ending with "🤖 Generated with [Claude Code](https://claude.com/claude-code)".`
		: '4. The pull requests are open already.'
}
5. Delete the branches of the run (\`git for-each-ref --format='%(refname:short)' refs/heads/${prefix}/ | xargs -r git branch -D\`) \
only when the push succeeded; otherwise keep them and name them in problem.\n
Set pushed when the atomic push succeeded. When a step after the push fails, go on with the next ones, and set problem.\n
Return, for each layer, its pull request and its commits as pushed, oldest first (\`git rev-list --reverse <base>..<branch>\`, the \
base being \`origin/main\` for the bottom layer and the layer below for the others). End with \`cd - && git worktree remove \
--force ${publishWt}\` in every case.`,
	{ phase: 'Publish', label: 'publish:push', schema: PUSHED },
)
// The pull request of a layer: as pushed, or as found by Discover
const pullRequests = new Map(stack.layers.map((l) => [l.branch, l.pr]))
const numbers = (list) => list.map((b) => pullRequests.get(b)).filter(Boolean)
const summaries = () => rounds.map((r) => ({ ...r, reviewed: numbers(r.reviewed), fixed: numbers(r.fixed) }))
if (!pushed?.pushed) {
	handBack.push(`Publish: ${pushed?.problem || 'the push agent did not return'}`)
	return { ready: false, handBack, prs: numbers(branches), rounds: summaries(), reviewers: reviewerStats(), threads }
}
// The push succeeded: what follows is replayed on the layers that have a pull request, and the rest goes back to the author
if (pushed.problem) handBack.push(`Publish: ${pushed.problem}`)
for (const s of pushed.stale || []) handBack.push(`Local branch left behind: ${s}`)
const pushedLayers = new Map(pushed.layers.map((l) => [layerOf(l.branch), l]))
for (const [branch, l] of pushedLayers) if (l.pr) pullRequests.set(branch, l.pr)
const prOf = (branch) => pullRequests.get(branch)
// The commit a round read, found again by its index among the commits of the layer as pushed: a rebase changes the SHAs, not the order
const commitAt = (branch, index) => {
	const commits = pushedLayers.get(branch)?.commits || []
	return commits[index - 1] || commits.at(-1)
}

// The steps GitHub gets, in the order of the run: in each round, the verifier settles the open threads, posts the review of each
// layer, then the author answers, and resolves when no round follows.
const steps = []
for (const { round } of rounds) {
	for (const t of threads) {
		for (const p of t.posts.filter((p) => p.round === round && p.by === 'reviewer')) steps.push({ pr: prOf(t.layer), reply: t.id, body: p.body })
		if (t.resolved?.round === round && t.resolved.by === 'reviewer') steps.push({ pr: prOf(t.layer), resolve: t.id })
	}
	for (const branch of branches) {
		const created = threads.filter((t) => t.round === round && t.layer === branch)
		if (!created.length) continue
		const count = (s) => {
			const n = created.filter((t) => t.severity === s).length
			return `${n} ${s}${n === 1 ? '' : 's'}`
		}
		steps.push({
			pr: prOf(branch),
			review: round,
			commit: commitAt(branch, created[0].index),
			body: `Review round ${round}: ${count('blocker')}, ${count('suggestion')}, ${count('question')}.`,
			comments: created.map((t) => ({
				thread: t.id,
				path: t.file,
				line: t.line,
				readAt: t.sha,
				body: t.target === t.layer ? t.body : `${t.body}\n\nThe fix belongs to ${prOf(t.target) ? `#${prOf(t.target)}` : `\`${t.target}\``}.`,
			})),
		})
	}
	for (const t of threads) {
		for (const p of t.posts.filter((p) => p.round === round && p.by === 'author')) {
			const fix = p.fix?.index && commitAt(p.fix.layer, p.fix.index)
			steps.push({ pr: prOf(t.layer), reply: t.id, body: fix ? `${p.body}\n\nFixed in ${fix}.` : p.body })
		}
		if (t.resolved?.round === round && t.resolved.by === 'author') steps.push({ pr: prOf(t.layer), resolve: t.id })
	}
}

const orphans = steps.filter((s) => !s.pr)
if (orphans.length) handBack.push(`Publish: ${orphans.length} steps not replayed, their layer has no pull request: ${JSON.stringify(orphans)}`)
// No layer has a pull request: nothing to replay and no checks to wait for, the orphans above go back to the author
let replayed = { checks: [] }
if (branches.some(prOf)) {
	replayed = await agent(
		`Replay a local review run on GitHub: run these steps in order, one at a time.\n
- A step with review posts one review on the pull request: \`gh api repos/{owner}/{repo}/pulls/<pr>/reviews\` with \`commit_id\` \
set to its commit, \`event: COMMENT\` (GitHub does not let the author request changes on their own pull request), its body, and one \
inline comment per entry of comments (\`path\`, \`line\`, \`side: RIGHT\`, the body as given). Each comment was written at the line \
of commit \`readAt\`, which is the same commit before a rebase: when \`git diff --quiet <readAt> <commit> -- <path>\` fails, find the \
line of the same code at the commit. Then read the ids of its comments (\`gh api repos/{owner}/{repo}/pulls/<pr>/reviews/<id>/comments\`) \
and of their threads (GraphQL \`reviewThreads\`), and keep them under the thread of each entry. When GitHub refuses a comment on \
its commit, post it on the head of the pull request, at the line of the same code, and list it in moved.
- A step with reply answers in that thread (\`gh api repos/{owner}/{repo}/pulls/<pr>/comments/<comment id>/replies\`), with the body as given.
- A step with resolve resolves that thread (\`resolveReviewThread\`).\n
Run \`git fetch origin\` first. Do not change any branch. When every step is posted, wait for the checks of each pull request \
(\`gh pr checks <pr> --watch\`) and report them. Set problem when a step fails.\n
Pull requests: ${branches
			.filter(prOf)
			.map((b) => `\`${b}\` #${prOf(b)}`)
			.join(', ')}.\n
Steps: ${JSON.stringify(
			steps.filter((s) => s.pr),
			null,
			2,
		)}`,
		{ phase: 'Publish', label: 'publish:replay', schema: REPLAYED, model: 'sonnet' },
	)
}
if (!replayed || replayed.problem) handBack.push(`Publish: ${replayed?.problem || 'the replay agent did not return'}`)
for (const c of replayed?.checks || []) if (!c.green) handBack.push(`#${c.pr}: a check is red`)

// --- Result: the merge stays manual. The author merges on GitHub, or asks the agent to (docs/conventions/code-review.md#rounds).

const reviewers = reviewerStats()
for (const r of reviewers) log(`Reviewer ${r.reviewer}: ${r.kept} of ${r.raised} kept, ${r.keptAlone} alone, missed ${JSON.stringify(r.missedByPass)}`)
return {
	ready: clean && !handBack.length,
	handBack,
	prs: numbers(branches),
	rounds: summaries(),
	reviewers,
	moved: replayed?.moved || [],
}

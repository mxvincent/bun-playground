export const meta = {
	name: 'deliver',
	description: 'Take a need from its issues to pull requests ready to merge: plan, then implement, open the pull requests and run review-stack',
	whenToUse:
		'Two runs. Plan: { need: string } creates the issues and returns the plan for the author to validate. Deliver: { stacks: number[][] (issue numbers, bottom to top, one array per stack or independent pull request)}',
	phases: [
		{ title: 'Plan', detail: 'search the issues, create the issue, or a milestone and its issues, group them into stacks' },
		{ title: 'Implement', detail: 'one agent per layer, bottom to top; independent stacks in parallel' },
		{ title: 'Submit', detail: 'open the pull requests of each stack, with assignee and labels' },
		{ title: 'Review', detail: 'review-stack on each stack, until it is ready to merge' },
	],
}

const PLAN = {
	type: 'object',
	properties: {
		milestone: {
			type: ['object', 'null'],
			description: 'The milestone when the need takes several pull requests',
			properties: { number: { type: 'integer' }, title: { type: 'string' }, url: { type: 'string' } },
			required: ['number', 'title', 'url'],
		},
		stacks: {
			type: 'array',
			description:
				'One entry per stack. Layers that depend on each other or touch the same files are one stack, bottom to top; an independent pull request is a stack of one layer.',
			items: {
				type: 'object',
				properties: {
					layers: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								issue: { type: 'integer' },
								title: { type: 'string' },
								scope: { type: 'string', description: 'What the pull request changes, and in which workspaces' },
							},
							required: ['issue', 'title', 'scope'],
						},
					},
				},
				required: ['layers'],
			},
		},
		questions: {
			type: 'array',
			items: { type: 'string' },
			description: 'Product decisions the author must take before the implementation',
		},
	},
	required: ['milestone', 'stacks', 'questions'],
}
const IMPLEMENTED = {
	type: 'object',
	properties: {
		branch: { type: 'string' },
		problem: { type: 'string', description: 'Empty when the branch is pushed and green, and the worktree removed' },
	},
	required: ['branch', 'problem'],
}
const SUBMITTED = {
	type: 'object',
	properties: {
		prs: { type: 'array', items: { type: 'integer' }, description: 'Pull request numbers, bottom to top' },
		problem: { type: 'string', description: 'Empty when every pull request is open, assigned and labeled' },
	},
	required: ['prs', 'problem'],
}

// --- Plan: the first run stops here, for the author to validate the plan.

if (!args?.stacks) {
	if (!args?.need) return { problem: 'Pass { need } to plan, or { stacks } to deliver a validated plan' }
	phase('Plan')
	const plan = await agent(
		`Turn this need into GitHub issues, following the "Issues" and "Labels" sections of \
docs/conventions/commits-and-branches.md:\n\n${args.need}\n
Search the existing issues first (\`gh issue list --state all --search ...\`) and reuse an open issue that documents the need. \
When the need fits one pull request, use one issue. Otherwise create a milestone whose description documents the whole need: \
the problem, the design and the decisions. Then create its issues (\`gh issue create --milestone <title>\`), sibling issues, each \
solved completely by one pull request; avoid sub-issues. Every issue is in English, assigned to \`@me\`, with its kind and \
\`pkg/\` labels. Then group the issues into stacks: layers that depend on each other or touch the same \
files form one stack, foundational work at the bottom; an independent pull request is a stack of its own. Write this order at the \
end of the milestone description. Do not write code \
and do not create branches. List in questions the product decisions the author must take; do not take them yourself.`,
		{ phase: 'Plan', label: 'plan', schema: PLAN },
	)
	if (!plan) return { problem: 'The plan agent did not return' }
	return {
		plan,
		next: `Validate the plan, then run deliver with { stacks: ${JSON.stringify(plan.stacks.map((s) => s.layers.map((l) => l.issue)))} }`,
	}
}

// --- Deliver: a validated plan, one array of issue numbers per stack, bottom to top.

const stacks = args.stacks
log(`Delivering ${stacks.map((s) => s.map((n) => `#${n}`).join(' <- ')).join(', ')}`)

// Each agent works in a worktree of its own and removes it in the same command as its last push: a worktree of the harness
// would stay behind with the commit (docs/conventions/code-review.md#run-by-the-local-agent).
const cleanUp = (wt) => `cd - >/dev/null && git worktree remove --force ${wt}`
// Copies the git-ignored local configs of the main checkout and installs the dependencies, with the script of an up-to-date
// origin/main: the base branch may not hold it yet. Until origin/main holds the script, the agent installs the dependencies only.
// The script runs from a variable, where `bash <(git show …)` would run an empty script and return 0 when it is missing.
const setup =
	'if script=$(git show origin/main:.claude/skills/worktree/worktree.sh 2>/dev/null); then bash -c "$script" worktree.sh setup; else bun install --frozen-lockfile; fi'

async function implementStack(issues, index) {
	const layers = []
	let base = 'main'
	for (const issue of issues) {
		const wt = `.claude/worktrees/implement-${issue}`
		const done = await agent(
			`Implement issue #${issue} (\`gh issue view ${issue} --comments\`), and only it. Start every command with \`cd ${wt} &&\`, \
except the first one: \`git fetch origin && git worktree add -b ${issue}-<slug> ${wt} origin/${base} && cd ${wt} && ${setup}\`, \
where the slug is a short kebab-case summary of the issue title. Follow the conventions of docs/conventions/ \
that govern the files you touch; write the tests that testing.md asks for, and a changeset when versioning.md asks for one. Before \
committing, the type-check and the tests of the workspaces you touched and \`bunx biome check --write .\` must pass. Make one commit \
whose message follows "Commit messages" and carries \`Closes #${issue}\`, then, in one command: \`git push -u origin <branch> && \
${cleanUp(wt)}\`. The branch stays in the repository for the next steps. Do not open a pull request. When the issue needs a \
product decision you cannot take, set problem and run \`${cleanUp(wt)}\`, from the worktree, before you return.`,
			{ phase: 'Implement', label: `implement:#${issue}`, schema: IMPLEMENTED, model: 'opus' },
		)
		if (!done || done.problem) return { error: `#${issue}: ${done?.problem || 'the implementation agent did not return'}`, layers }
		layers.push({ issue, ...done })
		base = done.branch
	}
	log(`Stack ${index + 1}: ${layers.map((l) => l.branch).join(' <- ')} pushed`)
	return { layers }
}

function submit(layers, index) {
	const stacked = layers.length > 1
	const wt = `.claude/worktrees/submit-${layers[0].issue}`
	return agent(
		`Open the pull requests of these pushed branches, bottom to top, following the "Pull requests" section of \
docs/conventions/commits-and-branches.md:\n${JSON.stringify(layers.map(({ issue, branch }) => ({ issue, branch })), null, 2)}\n
Start every command with \`cd ${wt} &&\`, except the first one: \`git fetch origin && git worktree add --detach ${wt} origin/main\`. ${
			stacked
				? '`gh stack init <branches, bottom to top>` adopts the branches, then `gh stack submit --auto --open`.'
				: '`gh pr create --fill-first --base main --head <branch>`.'
		} On each pull request: assign \`@me\`, add the labels of its issue, and check that the body starts with \`Closes #<issue>\` and \
explains why, ending with "🤖 Generated with [Claude Code](https://claude.com/claude-code)". End with \`${cleanUp(wt)}\` in the same \
command as your last \`gh\` call, and also when you set problem.`,
		{ phase: 'Submit', label: stacked ? `submit:stack-${index + 1}` : `submit:#${layers[0].issue}`, schema: SUBMITTED },
	)
}

// A stage that fails returns { error }, and the later stages pass it through, so that the result says where each stack stopped.
const results = await pipeline(
	stacks,
	(issues, _, index) => implementStack(issues, index),
	async ({ error, layers }, _, index) => {
		if (error) return { error }
		const submitted = await submit(layers, index)
		if (!submitted || submitted.problem) return { error: submitted?.problem || 'the submit agent did not return' }
		return { prs: submitted.prs }
	},
	async ({ error, prs }) => {
		if (error) return { ready: false, handBack: [error] }
		return (await workflow('review-stack', { prs })) || { ready: false, handBack: ['review-stack did not return'] }
	},
)

return stacks.map((issues, i) => ({ issues, result: results[i] }))

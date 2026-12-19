# 0001. The review rounds run locally and are published at the end

- Status: Accepted
- Date: 2026-12-19
- Issue: #508

## Context

The `review-stack` workflow runs the review rounds of
[code-review.md](../conventions/code-review.md#rounds) on a pull request or a stack. Until this
decision, every round went through GitHub:

- the verifier posted a review per round, then read the threads back with GraphQL
  (`reviewThreads`);
- the author agent pushed its fix commits and replied in the threads after the push;
- the next round read the threads from GitHub again;
- `deliver` pushed each branch and opened the pull requests before the first round.

Nobody reads a pull request while the workflow runs: the author looks at it once the run ends. Each
round still cost a push, a CI run that the next push cancelled, and several GitHub calls whose only
reader was the next agent.

## Decision

The rounds run locally, and GitHub gets them at the end, replayed round by round.

- The run works on branches of its own, `review/<bottom branch>/<branch>`, rebased on
  `origin/main` once, before round 1.
- The workflow keeps a ledger of the threads: the comment, the layer and the commit it was written
  on, the replies of the author and of the verifier, and the resolutions, with the round of each.
  The reviewers and the verifier read the ledger instead of GitHub.
- The author agent commits each round without pushing. It moves the branches of the run in one
  `git update-ref` transaction, so that a failed round leaves the run as it was.
- At the end, `scripts/review-stack.ts` replays the ledger. The workflow returns the ledger, and the
  agent that ran it passes the script the output file the Workflow tool writes (see "Why no model
  copies the ledger"). For each round, it pushes the commits
  the round read, in one atomic push, posts the verifier's replies and resolutions, the review of
  each layer with `commit_id` set to the commit the round read, then pushes the fix commits and posts
  the replies of the author, which name their fix commit, and the resolutions. The pull requests
  that do not exist yet open on the first push.
- The mechanical steps, git and GitHub commands only, run in that script, not in agents: finding the
  layers, preparing the branches of the run, and the publication. A workflow script cannot run a
  command, so for Discover and Prepare a small agent runs it with its input and its hash, which the
  script checks. An agent steps in only for a rebase conflict.

### Why one push per round

GitHub decides that a comment is outdated when the pull request receives a push that changes its
line. A first version pushed once and posted every review after the push, on the older commits: no
push followed them, so GitHub showed none as outdated, although later rounds had changed their lines
(#509, round 1). Pushing the commits of each round before its review and the fixes after it lets
GitHub mark them as during a review on GitHub. The first push sets each branch to the commits of
round 1; the next ones only add commits, so they are not forced.

### Why no model copies the ledger

A workflow script has no file system and cannot run a command: to pass data to a command, an agent
has to copy it. The ledger of the second run on #509 was 22,660 characters. The Haiku agent that ran
the publish copied it with `"by":"author"` changed to `"by":"reviewer"`, twice, and the script
refused it on its hash. The workflow now returns the ledger. The Workflow tool writes the result of
a run to an output file, byte for byte, and the script reads the ledger from that file.

The pull requests look the same as before: one review per round and per pull request posted with
`event: COMMENT`, the severity prefixes, one thread per finding, the replies and the resolutions.

### Finding the commits again

A rebase changes the SHAs of a layer but keeps the order of its commits. The ledger records, for
each comment and each fix, the index of its commit in its layer (`git rev-list --count <base>..<head>`
at that moment). After the push, the commit at that index among the pushed commits of the layer is
the same change. A line is recomputed only when the file differs between the commit that was read
and the pushed one: after a rebase with a conflict, or on a `main` that moved.

## Consequences

- The pushes all happen in the replay, a few seconds apart. Each one starts a CI run that the next
  one cancels (`cancel-in-progress`): only the run of the last push goes to the end. The author agent
  still runs the type-check, the tests and Biome before each local commit.
- The replay costs no tokens: on the first run of #509, the agents that pushed and replayed cost
  805k tokens. On the second run, the script published three pull requests in 1 min 35 s, the wait
  for the checks included.
- Publishing is a step for the agent that ran the workflow, after the run, as posting the summary
  of the run already was.
- Each comment points at the commit it was written on. A line that a later round fixed shows as
  outdated, as it would have on GitHub during the rounds.
- The timeline of a pull request lists the commits by their date, which is the time of their round,
  before the reviews of the replay: GitHub sorts the commits of the timeline by date, not by push.
- In a stack, an upper layer is pushed with commits rebased on the final state of the layers below.
  Between two pushes of the replay, its pull request can show a fix of a lower layer that the lower
  pull request does not show yet. The last push brings every layer to its final state.
- The timestamps of the reviews and replies are those of the replay, a few minutes apart, not those
  of the rounds.
- The work of a run lives only in local branches until the end. A run that stops leaves its
  branches `review/<bottom branch>/*`, and the next run on the same stack refuses to start until
  they are handled.
- A comment whose line GitHub refuses, or whose code a conflict changed, is posted on its file
  (`subject_type: file`) with its line in the text, and reported by the run.
- A run on pull requests that are already open force-pushes them with a lease on the SHA read at
  the start: a commit pushed by someone else during the run makes the push fail, and the run hands
  back with its branches kept.
- A thread that someone else opens on a pull request during the run is not seen by the rounds.

## Options considered

- **Keep publishing each round.** Simple, and GitHub shows the real chronology, but it costs a push,
  a CI run and GitHub calls per round, which nobody reads during the run.
- **Replay after one push.** Fewer CI runs, but GitHub does not mark the comments as outdated (see
  "Why one push per round").
- **Publish from the workflow, through an agent that copies the ledger.** The ledger is too long to
  copy without error (see "Why no model copies the ledger").
- **Replay with agents.** An agent can push, post and remap lines, but each of its turns reads its
  whole context again: 805k tokens on the first run of #509, for commands whose order the workflow
  already knows.
- **Post only a final review on the head.** One call, but the comments of the earlier rounds would
  sit on code that has changed since, and the history of the answers would be lost.

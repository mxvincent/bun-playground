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

The rounds run locally, and GitHub gets them once, at the end.

- The run works on branches of its own, `review/<bottom branch>/<branch>`, rebased on
  `origin/main` once, before round 1.
- The workflow keeps a ledger of the threads: the comment, the layer and the commit it was written
  on, the replies of the author and of the verifier, and the resolutions, with the round of each.
  The reviewers and the verifier read the ledger instead of GitHub.
- The author agent commits each round without pushing. It moves the branches of the run in one
  `git update-ref` transaction, so that a failed round leaves the run as it was.
- At the end, one agent pushes every layer in one atomic push and opens the pull requests that do
  not exist yet. A second agent replays the ledger in its order: for each round, the verifier's
  replies and resolutions, the review of each layer posted with `commit_id` set to the commit the
  round read, then the replies of the author with their fix commit, and the resolutions.

The pull requests look the same as before: one review per round and per pull request posted with
`event: COMMENT`, the severity prefixes, one thread per finding, the replies and the resolutions.

### Finding the commits again

A rebase changes the SHAs of a layer but keeps the order of its commits. The ledger records, for
each comment and each fix, the index of its commit in its layer (`git rev-list --count <base>..<head>`
at that moment). After the push, the commit at that index among the pushed commits of the layer is
the same change. A line is recomputed only when the file differs between the commit that was read
and the pushed one: after a rebase with a conflict, or on a `main` that moved.

## Consequences

- One push and one CI run per run, instead of one per round. The author agent still runs the
  type-check, the tests and Biome before each local commit.
- Each comment points at the commit it was written on. A line that a later round fixed shows as
  outdated, as it would have on GitHub during the rounds.
- The timeline of a pull request shows all its commits first, then the reviews and the replies:
  GitHub dates the commits of one push together. The diff of each comment still shows the commit it
  was written on.
- The timestamps of the reviews and replies are those of the replay, a few minutes apart, not those
  of the rounds.
- The work of a run lives only in local branches until the end. A run that stops leaves its
  branches `review/<bottom branch>/*`, and the next run on the same stack refuses to start until
  they are handled.
- A comment that GitHub refuses on an old commit is posted on the head of the pull request and
  reported by the run.
- A run on pull requests that are already open force-pushes them with a lease on the SHA read at
  the start: a commit pushed by someone else during the run makes the push fail, and the run hands
  back with its branches kept.
- A thread that someone else opens on a pull request during the run is not seen by the rounds.

## Options considered

- **Keep publishing each round.** Simple, and GitHub shows the real chronology, but it costs a push,
  a CI run and GitHub calls per round, which nobody reads during the run.
- **Replay with one push per round.** The timeline would interleave the commits and the reviews as
  they happened, but every push starts a CI run, and the upper layers of a stack would be
  force-pushed each time a lower layer changes.
- **Post only a final review on the head.** One call, but the comments of the earlier rounds would
  sit on code that has changed since, and the history of the answers would be lost.

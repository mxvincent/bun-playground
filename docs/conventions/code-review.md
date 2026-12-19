# Code review

A review reads a pull request in five passes, in this order: structure, correctness, performance,
readability, then conventions. Each pass looks for what CI cannot see. Formatting, lint, import
order, types and the title and labels of the pull request are checked by tools (see
[README.md](./README.md)) and MUST NOT be raised in a review.

## Passes

### 1. Structure and organization

Read the pull request as a whole before reading any line.

- Each change MUST sit in the workspace and the layer that own it, and dependencies MUST follow the
  [dependency direction](./workspace-structure.md#dependency-direction).
- Files MUST follow the layout of their workspace ([package](./workspace-structure.md#layout-of-a-package),
  [application](./workspace-structure.md#layout-of-an-application)), and only the public surface goes
  through the [barrel](./workspace-structure.md#barrel-files).
- A module SHOULD have one responsibility. Flag a new module that duplicates one that already exists.
- The pull request MUST hold one concern, the one of its issue. Unrelated changes go to their own
  issue (see [commits-and-branches.md](./commits-and-branches.md#issues)).

### 2. Bugs and edge cases

Read each changed function for the inputs and states it must handle.

- Edge inputs: empty collections, `undefined` and `null`, zero and negative numbers, boundaries of
  pagination and ranges, duplicated values.
- Failure paths: every error is a typed error with its code (see
  [code-style.md](./code-style.md#errors)); no error is swallowed; a partial write is rolled back by a
  transaction.
- Concurrency: two requests or two consumers running the same code at the same time, a message
  delivered twice.
- Tests: the changed behavior MUST be covered by a test that fails without the change (see
  [testing.md](./testing.md#what-to-test)). Exhaustive test matrices are welcome; a duplicated test
  — two tests that check the same behavior — is not.

### 3. Performance

Read each changed path for the data volume and the load it will meet in production.

- Event loop: a request or a message handler MUST NOT block the event loop. Flag synchronous I/O
  (`readFileSync`, `Bun.spawnSync`, synchronous crypto), CPU-heavy loops, and `JSON.parse` or
  `JSON.stringify` of an unbounded payload on a hot path.
- Database: flag a query inside a loop (N+1), a query on an unbounded result set without
  pagination, and a filter or a sort on a column without an index.
- Concurrency: independent `await`s run one after the other SHOULD run together with
  `Promise.all`; a `Promise.all` over an unbounded list MUST limit its concurrency.
- Memory: flag a whole table, file or queue loaded in memory where a stream or a page would do, and
  a cache or a map that grows without bound.
- A finding states the volume that makes it a problem: "10,000 rows load in one query" is a
  finding, "this could be slow" is not.

### 4. Readability and maintainability

- Names MUST state what a value means, not its type or how it is computed (see
  [naming.md](./naming.md)).
- Prefer the simplest code that does the job: flag dead code, needless indirection, a reimplemented
  helper that the repository already provides, and a comment that repeats the code.
- A suggestion in this pass is a SHOULD: the author MAY decline it with a reason.

### 5. Adherence to the conventions

Check the rules of [`docs/conventions/`](./README.md) that no tool enforces, in the documents that
govern the changed files. A violation of a MUST rule is a blocker; a deviation from a SHOULD rule
MUST be justified in the pull request.

## Rounds

A pull request, or each pull request of a stack, goes through rounds of review. Agents run them; the
author of the pull request drives them and merges.

1. **Review.** One reviewer on Fable reads each pull request through every pass. The reviewer MUST
   run on another model than the author of the code, which runs on Opus. The reviewers of the pull
   requests of a stack work in parallel. A reviewer does not raise again a problem that already has a
   review thread. The first round reads the whole pull request. The next rounds read only what the
   previous round changed in it: its fix commit, and how a rebase conflict was resolved. A pull
   request that the previous round did not change is not reviewed again.
2. **Verification.** One verifier per stack reads the findings of the reviewers of every pull
   request. It keeps a problem raised on several pull requests once, then checks each
   finding against the code. It keeps a finding only when it can name the input or state that
   triggers it and check that the stated result is the actual one. The verifier MUST NOT add a
   finding of its own. For each kept finding, it chooses the pull request where the fix belongs: the
   lowest layer that introduced the code at fault, which is not always the layer where it was
   raised.
3. **Threads.** The verifier opens one thread per kept finding, one review per pull request with
   one inline comment per finding, in the [format below](#comments), so that each finding has a
   thread to answer. The comment goes on the pull request where the fix belongs when the line is in
   its diff, otherwise on the pull request where it was raised, and names the pull request of the
   fix. GitHub does not let the author of a
   pull request approve it or request changes on it, so the review is posted as a comment
   (`event: COMMENT`); the `blocker:` prefix carries the severity. It also reads the reply of the
   author on each open thread and the code: it resolves a settled thread (the fix resolves the
   finding, or the reason to decline holds), and replies with the point still wrong on the others.
   A thread the author has not answered yet stays open, without a reply. The local agent keeps the
   threads of every round locally and publishes them at the end of the run, each review on the
   commit it read (see [Run by the local agent](#run-by-the-local-agent)).
4. **Answer.** The author answers every comment. A blocker MUST be fixed. A suggestion is fixed or
   declined with a reason. A question gets an answer.
5. **Next round or merge.**
   - When the round raised a blocker, or a blocker thread is still open, another round starts from
     step 1. When a third round still raises a blocker, the author takes over.
   - Otherwise, the author resolves the threads they answered. Once no thread is open, the pull
     request or the stack is ready to merge.

The merge stays manual: the author merges on GitHub, or asks the agent to. Before the merge, the
stack is rebased and pushed, and its checks are green (see
[commits-and-branches.md](./commits-and-branches.md#merging)).

The release pull request is out of these rounds: the repository admin merges it (see
[versioning.md](./versioning.md#release-pipeline)).

### Run by the local agent

The `review-stack` workflow (`.claude/workflows/review-stack.js`) runs these rounds on a pull
request, a stack, or committed branches that have no pull request yet, until it is ready to merge.
The rounds run locally, and GitHub gets them at the end (see
[ADR 0001](../adr/0001-review-rounds-run-locally.md)). The mechanical steps, git and GitHub commands
only, run in `scripts/review-stack.ts`:

- **Discover.** A small agent starts the script, which finds the layers, bottom to top, and the open review threads.
- **Prepare.** The run copies each branch to a branch of its own, `review/<bottom branch>/<branch>`,
  and rebases the stack on an up-to-date `origin/main`, once. An agent resolves a rebase conflict.
- **Rounds.** The reviewers of all layers run in parallel and read the commits of the run. One agent
  verifies for the whole stack and posts nothing: the workflow keeps the threads, the replies and the
  resolutions in a ledger, with the commit each review read. One author agent answers a round for
  the whole stack, in one worktree of its own: it fixes the layers bottom to top, rebasing each layer
  on the one below as it goes, so it sees a conflict when it creates it and tests each layer on its
  real base. It commits on branches of the round and moves the branches of the run in one
  transaction, so that a failed round leaves the run as it was. It pushes nothing.
- **Publish.** The workflow returns the ledger as `publish`, and the agent that ran it publishes
  with `bun scripts/review-stack.ts publish <output file of the run>`, the file the Workflow tool
  writes: the ledger is too long for a model to copy without error. For `deliver`, the same command
  publishes every stack of its output file. The script rebases the stack again when `main` moved, then replays the rounds in
  their order. For each round, it pushes the commits the round read, in one atomic push, settles the
  open threads, posts the review of each layer on the commit it read (`commit_id`), pushes the fix
  commits, then posts the replies of the author, which name their fix commit, and the resolutions.
  Each later push changes lines that earlier comments point at, so GitHub marks those comments
  outdated. The pull requests that do not exist yet open on the first push. The
  commits of a layer keep their order through a rebase, so the commit a round read is found again
  by its index. When `main` moved and a layer conflicts with it, the rounds are published on the
  old base. Last, the script waits for the checks of each pull request, within the time the agent
  gives it, and reports a check still running as pending.

A reviewer that does not return runs once more. No workflow merges. The `deliver` workflow
(`.claude/workflows/deliver.js`) starts from the need: it creates the issues, implements them on
local branches and runs `review-stack` on each stack, which opens the pull requests. Its agents also
work in worktrees of their own, removed once they have committed. The workflow hands back to the author
when a layer misses a review, when a finding needs a product decision, when a conflict or a red check
resists a fix, or when a third round still raises a blocker. What the rounds did is published in
every case, so that the author finds the open threads on GitHub; when a push fails, the script
keeps the branches of the run.

After a run, before the approval, the agent posts a summary on each pull request of the stack: the
findings of each round, and the time and the tokens of each step, with the same data as JSON in an
HTML comment marked `review-stack-metrics`, to compute metrics across runs. A workflow script cannot
read the clock nor the usage of its agents, so `bun scripts/workflow-report.ts <transcript directory>
<output file>` builds the summary from the transcripts and the result of the run; the Workflow tool
gives both paths.

## Comments

- Comments MUST be in English (see [commits-and-branches.md](./commits-and-branches.md#language)).
- Each comment MUST sit on the line it is about and state the problem with a concrete case: the
  input or state, and the wrong result. "This could break" is not a finding.
- Each comment MUST open with the intent behind the change it asks for: what the code should do,
  and why, in one or two plain sentences. A reader of that opening alone knows what to change and
  why. The case and the proposed fix follow.
- A comment SHOULD stay short: the severity, the intent, the case, a fix when one is clear. It
  leaves out what the diff already shows.

  ```text
  suggestion: removing a worktree must not delete the default branch, which the other worktrees
  follow. Case: the main checkout is on `work`; `worktree.sh add main`, then `worktree.sh remove main`
  deletes the local `main`. Skip the deletion when the branch is the default branch.
  ```
- Each comment MUST start with its severity:
  - `blocker:` a bug, or a violation of a MUST rule. The pull request does not merge until it is
    fixed.
  - `suggestion:` an improvement or a SHOULD rule. The author decides.
  - `question:` the reviewer needs an answer before judging.
- The author answers every comment, with a fix or a reason, in the same way: what changed, and why
  when it differs from the request. In the next round, the verifier resolves
  the thread once it is settled; when no round follows, the author resolves it (see [Rounds](#rounds)).

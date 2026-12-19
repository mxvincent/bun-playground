---
name: worktree
description: Create, set up, list or remove a git worktree of this repository in one command, with the local configs (.env, config.json, settings.local.json) and the dependencies installed. Use before starting work on a new branch, when a worktree lacks node_modules or .env, or when a branch is merged and its worktree can go.
argument-hint: "add <branch> [base] | setup [path] | remove <branch|path> [--force] | list"
allowed-tools: Bash(.claude/skills/worktree/worktree.sh:*)
---

# Worktree

Run `.claude/skills/worktree/worktree.sh $ARGUMENTS` in one Bash call, with no other step before
it, in this form: `allowed-tools` pre-approves only this prefix. The path is relative: the command
runs from the root of the main checkout, or of a worktree whose branch holds this skill. From any
other directory (`applications/account`, a worktree cut before this skill), `cd` to the root of the
main checkout first. Report the result in one line. If it created a worktree, run the next
commands of the task from the `ready` path (`cd <path> && …`).

## Commands

Run `.claude/skills/worktree/worktree.sh <command>` from the root of the main checkout or of a
worktree that holds this skill. The script acts on the worktrees of the main checkout in both cases.

| Command | Effect |
| --- | --- |
| `add <branch> [base]` | Creates `.claude/worktrees/<branch>`. Checks out the local branch, or tracks `origin/<branch>`, or creates the branch from `base` (default `origin/main`). Then runs `setup`. |
| `setup [path]` | Copies the local configs of the main checkout that the worktree does not have yet (it keeps its own), and runs `bun install --frozen-lockfile`. Use it on a worktree made by `git worktree add` (for example by a workflow). |
| `remove <branch\|path> [--force]` | Removes the worktree. Refuses when it has changes, unless `--force`. Also clears a worktree whose directory was deleted. Deletes the local branch when its tip is in `origin/main`, or when its pull request is merged (squash merge) at the same tip; keeps the default branch. A path is read as a path only when it holds a `/` (or is `.`) and names a worktree; anything else is a branch, and must be the branch of the worktree at its path. |
| `list` | Lists the worktrees. |

The local configs are the git-ignored `.env`, `*.env`, `config.json`, `config.*.json` and
`.claude/settings.local.json` of the main checkout, except `*.example.*`, `node_modules/` and
`tmp/`. They are copied, not linked: a worktree can change its own `.env` without changing the
others.

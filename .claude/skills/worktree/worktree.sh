#!/usr/bin/env bash
# Git worktrees of this repository, ready to build, test and commit in one command.
#
#   worktree.sh add <branch> [base]   create .claude/worktrees/<branch>; base defaults to origin/main
#   worktree.sh setup [path]          copy the local configs and install the dependencies again
#   worktree.sh remove <branch|path> [--force]
#   worktree.sh list
#
# A new worktree gets the local configs of the main checkout (git-ignored .env, *.env, config.json,
# config.*.json, .claude/settings.local.json) and a frozen `bun install`, which links the packages
# from the Bun cache in about a second.
set -euo pipefail

main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
root="$main/.claude/worktrees"

die() { echo "worktree: $*" >&2; exit 1; }

slug_path() { # <branch> → path of its worktree
	echo "$root/${1//\//-}"
}

path_of() { # <branch|path> → worktree path; a path is read only when it names a registered worktree
	local dir
	# grep reads the whole list (no -q): exiting early would kill git with SIGPIPE on a long list.
	if [[ $1 == */* || $1 == . || $1 == .. ]] && dir=$(cd "$1" 2>/dev/null && pwd -P) &&
		git -C "$main" worktree list --porcelain | grep -xF "worktree $dir" >/dev/null; then
		echo "$dir"
	else
		slug_path "$1"
	fi
}

registered() { # <path> → branch of the worktree registered at this path (empty when detached); fails when none is
	# awk reads the whole list: exiting early would kill git with SIGPIPE on a long list.
	git -C "$main" worktree list --porcelain | awk -v wt="worktree $1" '
		$0 == wt { found = 1; open = 1; next }
		open && /^branch / { branch = substr($0, length("branch refs/heads/") + 1) }
		open && /^$/ { open = 0 }
		END { if (found) print branch; exit !found }'
}

configs() { # git-ignored local configs of the main checkout, one path per line
	git -C "$main" ls-files --others --ignored --exclude-standard --directory |
		grep -E '(^|/)(\.env|[^/]+\.env|config\.json|config\.[^/]+\.json|settings\.local\.json)$' |
		grep -vE '(^|/)(node_modules|\.claude/worktrees|tmp)/|\.example\.' || true
}

setup() { # <path>
	local wt=$1 file
	if [[ $(cd "$wt" && pwd -P) != $(cd "$main" && pwd -P) ]]; then
		# One path per line: a path may hold spaces.
		while IFS= read -r file; do
			[[ -n "$file" ]] || continue
			if [[ -e "$wt/$file" ]]; then echo "kept    $file"; continue; fi
			mkdir -p "$wt/$(dirname "$file")"
			cp -c "$main/$file" "$wt/$file" 2>/dev/null || cp "$main/$file" "$wt/$file"
			echo "config  $file"
		done < <(configs)
	fi
	(cd "$wt" && bun install --frozen-lockfile 2>&1 | tail -1 | sed 's/^/deps    /')
}

add() { # <branch> [base]
	local branch=${1:?branch required} base=${2:-origin/main} wt
	wt=$(slug_path "$branch")
	# A worktree whose directory was deleted stays registered, and git would refuse its path.
	git -C "$main" worktree prune
	if [[ -d "$wt" ]]; then
		# A leftover directory is not a worktree: git would answer for the main checkout around it.
		[[ $(git -C "$wt" rev-parse --show-toplevel 2>/dev/null) == $(cd "$wt" && pwd -P) ]] ||
			die "not a worktree: $wt (delete the leftover directory, then run add again)"
		# Two branches can share a path (`feat/login` and `feat-login`): reuse it only for this branch.
		[[ $(git -C "$wt" branch --show-current) == "$branch" ]] ||
			die "$wt holds another branch than $branch"
		echo "exists  $wt"
		return
	fi
	# A branch already present locally needs nothing from the remote: work offline too.
	git -C "$main" fetch --quiet origin || echo "worktree: fetch from origin failed, using the local refs" >&2
	if git -C "$main" show-ref --quiet "refs/heads/$branch"; then
		git -C "$main" worktree add --quiet "$wt" "$branch"
	elif git -C "$main" show-ref --quiet "refs/remotes/origin/$branch"; then
		git -C "$main" worktree add --quiet --track -b "$branch" "$wt" "origin/$branch"
	else
		git -C "$main" worktree add --quiet --no-track -b "$branch" "$wt" "$base"
	fi
	echo "branch  $branch ($(git -C "$wt" log -1 --format='%h %s'))"
	setup "$wt"
	echo "ready   $wt"
}

remove() { # <branch|path> [--force]
	local wt branch tip pr default
	wt=$(path_of "${1:?branch or path required}")
	# The branch comes from git, not from the directory: the directory may be gone.
	if ! branch=$(registered "$wt"); then
		[[ -d "$wt" ]] && die "not a worktree: $wt (delete the leftover directory)"
		die "no worktree at $wt"
	fi
	# Two branches can share a path (`feat/login` and `feat-login`): remove it only for its branch.
	# A detached worktree holds no branch, so no other branch either.
	if [[ $wt == "$(slug_path "$1")" && -n $branch && $branch != "$1" ]]; then
		die "$wt holds another branch than $1"
	fi
	local force=(); [[ ${2:-} == --force ]] && force=(--force)
	# The worktree may be the current directory: run the rest from the main checkout.
	cd "$main"
	# git names the cause, and suggests --force itself when the worktree has changes.
	git worktree remove ${force[@]+"${force[@]}"} "$wt" || exit 1
	echo "removed $wt"
	[[ -n "$branch" ]] || return 0
	# The default branch is an ancestor of itself: keep it, with its upstream.
	default=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
	if [[ $branch == "${default#origin/}" ]]; then
		echo "kept    branch $branch (default branch)"
		return
	fi
	git fetch --quiet origin || true
	tip=$(git rev-parse "refs/heads/$branch")
	if git merge-base --is-ancestor "$tip" origin/main 2>/dev/null; then
		git branch --quiet -D "$branch" && echo "deleted branch $branch (merged in origin/main)"
		return
	fi
	pr=$(gh pr view "$branch" --json state,headRefOid -q '.state + " " + .headRefOid' 2>/dev/null || true)
	if [[ $pr == "MERGED $tip" ]]; then
		git branch --quiet -D "$branch" && echo "deleted branch $branch (pull request merged)"
	elif [[ $pr == MERGED* ]]; then
		echo "kept    branch $branch (commits not in its merged pull request)"
	else
		echo "kept    branch $branch (not merged)"
	fi
}

case ${1:-list} in
	add) shift; add "$@" ;;
	setup)
		wt=$(git -C "${2:-.}" rev-parse --show-toplevel 2>/dev/null) || die "not a worktree: ${2:-.}"
		setup "$wt"
		;;
	remove) shift; remove "$@" ;;
	list) git -C "$main" worktree list ;;
	*) die "usage: worktree.sh add <branch> [base] | setup [path] | remove <branch|path> [--force] | list" ;;
esac

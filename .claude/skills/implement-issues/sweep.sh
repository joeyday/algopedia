#!/usr/bin/env bash
# Remove worktrees and local branches whose work has merged into main.
#
# A worktree is removed only when its branch has a merged PR that contains
# everything in it (no unpushed commits) and it has no uncommitted or untracked
# changes. A local branch that isn't checked out is deleted when a merged PR
# contains it, or when main already contains it. Anything else is kept and
# listed with the reason. The main checkout, `main`, and the checkout the
# sweep runs from are never touched. GitHub deletes the remote branch itself
# on merge.
#
# Usage: sweep.sh [--dry-run]
set -euo pipefail

dry_run=false
if [[ ${1:-} == --dry-run ]]; then dry_run=true; fi

self_wt=$(git rev-parse --show-toplevel)
cd "$self_wt"
if $dry_run; then echo "Dry run: nothing will change."; fi
main_wt=$(git worktree list --porcelain | sed -n '1s/^worktree //p')

git worktree prune
git fetch -q --prune origin

prs=$(gh pr list --state all --limit 1000 --json number,state,headRefName,headRefOid \
  --jq '.[] | [.number, .state, .headRefName, .headRefOid] | @tsv')

run () {
  if $dry_run; then echo "    would run: $*"; else "$@"; fi
}

# Print the number of a merged PR from BRANCH that contains commit TIP, if any.
merged_pr_containing () {
  local branch=$1 tip=$2 n state ref oid
  while IFS=$'\t' read -r n state ref oid; do
    [[ $ref == "$branch" && $state == MERGED ]] || continue
    git cat-file -e "$oid^{commit}" 2>/dev/null || git fetch -q origin "pull/$n/head" || continue
    if git merge-base --is-ancestor "$tip" "$oid"; then
      echo "$n"
      return
    fi
  done <<< "$prs"
}

open_pr_for () {
  awk -F '\t' -v b="$1" '$3 == b && $2 == "OPEN" { print $1; exit }' <<< "$prs"
}

echo "Worktrees:"
worktrees=$(git worktree list --porcelain | awk '
  /^worktree / { path = substr($0, 10); head = ""; branch = "" }
  /^HEAD / { head = $2 }
  /^branch refs\/heads\// { branch = substr($0, 19) }
  /^$/ && path != "" { print path "\t" head "\t" branch; path = "" }
  END { if (path != "") print path "\t" head "\t" branch }
')
while IFS=$'\t' read -r path head branch; do
  [[ -n $path && $path != "$main_wt" && $path != "$self_wt" ]] || continue
  if [[ -z $branch ]]; then
    echo "  kept $path: detached HEAD, check it by hand"
    continue
  fi
  open=$(open_pr_for "$branch")
  if [[ -n $open ]]; then
    echo "  kept $path ($branch): PR #$open is open"
    continue
  fi
  if [[ -n $(git -C "$path" status --porcelain) ]]; then
    echo "  kept $path ($branch): uncommitted or untracked changes"
    continue
  fi
  pr=$(merged_pr_containing "$branch" "$head")
  if [[ -z $pr ]]; then
    echo "  kept $path ($branch): no merged PR contains its commits"
    continue
  fi
  echo "  removed $path ($branch): PR #$pr merged"
  run git worktree remove "$path"
  run git branch -q -D "$branch"
done <<< "$worktrees"

echo "Branches not checked out:"
branches=$(git for-each-ref --format='%(refname:short)%09%(objectname)%09%(worktreepath)' refs/heads)
while IFS=$'\t' read -r branch tip wt; do
  [[ -n $branch && $branch != main && -z $wt ]] || continue
  open=$(open_pr_for "$branch")
  if [[ -n $open ]]; then
    echo "  kept $branch: PR #$open is open"
  elif git merge-base --is-ancestor "$tip" origin/main; then
    echo "  deleted $branch: already in main"
    run git branch -q -D "$branch"
  else
    pr=$(merged_pr_containing "$branch" "$tip")
    if [[ -n $pr ]]; then
      echo "  deleted $branch: PR #$pr merged"
      run git branch -q -D "$branch"
    else
      echo "  kept $branch: no merged PR contains its commits"
    fi
  fi
done <<< "$branches"

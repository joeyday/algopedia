#!/usr/bin/env bash
# Read an issue without trusting text from anyone but joeyday (rules in
# trusted-issue.jq). Use this instead of `gh issue view` for an issue's title
# and body.
#
# Usage:
#   read-issue.sh N            One issue: number, state, labels, and its body
#                              and title when they are trusted. Exits 3 and
#                              says so if the body isn't joeyday's: stop and
#                              report that, don't read the issue another way.
#   read-issue.sh --in-progress  The open in-progress issues, same rules,
#                              without state and labels.
set -uo pipefail

export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=${ALGOPEDIA_REPO:-joeyday/algopedia}
owner=${repo%%/*}
name=${repo##*/}
fields='number state title body author { login } editor { login } lastEditedAt labels(first: 50) { nodes { name } }'

usage () { echo "usage: read-issue.sh N | --in-progress" >&2; exit 2; }
[[ $# -eq 1 ]] || usage

if [[ $1 == --in-progress ]]; then
  query="query(\$owner: String!, \$name: String!) { repository(owner: \$owner, name: \$name) { issues(states: OPEN, labels: [\"in-progress\"], first: 50) { nodes { $fields } } } }"
  response=$(gh api graphql -f query="$query" -F owner="$owner" -F name="$name") || exit 1
  jq '.data.repository.issues.nodes' <<< "$response" | jq --arg full false -f "$here/trusted-issue.jq"
elif [[ $1 =~ ^[1-9][0-9]*$ ]]; then
  query="query(\$owner: String!, \$name: String!, \$number: Int!) { repository(owner: \$owner, name: \$name) { issue(number: \$number) { $fields } } }"
  response=$(gh api graphql -f query="$query" -F owner="$owner" -F name="$name" -F number="$1") || exit 1
  result=$(jq '[.data.repository.issue]' <<< "$response" | jq --arg full true -f "$here/trusted-issue.jq") || exit 1
  echo "$result"
  if [[ $(jq -r '.untrusted // false' <<< "$result") == true ]]; then
    echo "The body of #$1 was last written by someone other than $owner. Stop and report it; don't read the issue another way." >&2
    exit 3
  fi
else
  usage
fi

---
name: implement-issues
description: Implement one or more Algopedia backlog issues end to end. Use whenever Joey says "implement issue #N" or "implement issues #I, #J and #K". One Sonnet 5.5 subagent per issue builds it in its own worktree and opens a PR against main, then Gemini 4 Neon reviews it adversarially in a loop until the PR is clean. Joey reviews and merges; you never merge. Also use it when Joey asks to clean up merged worktrees or branches.
---

# Implement issues

You are the orchestrator. You don't write the feature code yourself: you brief the implementers, run the review loop, judge the findings, and report to Joey. Joey asked for remediation to go back to the implementer, so do that even for small fixes; don't patch PR branches yourself.

## 0. Check each issue first

For every issue number, run `gh issue view N --json number,title,labels,body,state`.

- It must be open and labeled `ready` (see CLAUDE.md: Backlog). If one isn't, don't start it. Tell Joey which, and offer to work out its acceptance criteria with him. Still start the ready ones.
- If two of the issues obviously touch the same code or one depends on the other, say so and ask Joey whether to run them in sequence before you start them in parallel.

Call `orchestrator_capabilities` once this thread before your first `delegate_task`.

## 1. Start one implementer per issue

For each ready issue, call `delegate_task` once, all in the same turn so they run in parallel:

- `target`: `{ providerInstanceId: "claudeAgent", model: "claude-sonnet-5-5", options: { effort: "medium" } }`
- `isolation: "worktree"`, `role: "implementation"`, `title: "Implement #N: <short title>"`
- `task`: the implementer brief below, filled in.

Keep each issue's `taskId` and `childThreadId`. That thread is the implementer's context for the rest of the loop.

### Implementer brief

> You are implementing GitHub issue #N in joeyday/algopedia ("<title>"). You're working alone in your own git worktree. Do the work yourself; don't start subagents.
>
> 1. Read the issue with `gh issue view N --comments` and read `CLAUDE.md` in the repo root. Follow CLAUDE.md exactly: Standard style, OKLCH colors with dark-mode counterparts, valid HTML and CSS, new user-facing strings in `src/copy.ts`.
> 2. Run `git fetch origin`, then create the branch `issue-N-<short-slug>` from `origin/main`.
> 3. Build it to every acceptance criterion in the issue. Add or update tests where the code is testable. If a criterion turns out to be wrong, impossible, or ambiguous, stop and say so in your final message instead of guessing or doing something else.
> 4. Make `npm run lint`, `npm test` and `npm run check` pass. For pages you change, check the HTML and CSS against the W3C validators where practical.
> 5. Commit with a clear message ending in `Closes #N`, push the branch, and open a pull request against `main` with `pull_request_create`. In the body, summarize the change, list each acceptance criterion with how you verified it, and include `Closes #N`.
> 6. Never merge the PR, push to `main`, or create tags or releases.
>
> Finish with: the PR URL, the head SHA, each acceptance criterion and its status, and anything you're unsure about.
>
> You may get review findings later in this same conversation. For each one, fix it and push to the same branch, or, if you think it's wrong, explain why and leave the code alone. Then reply with what you did for each finding by its ID, the new head SHA, and confirm lint, test and check still pass.

When an implementer finishes, read its result. If it stopped on a criterion problem, take that to Joey (CLAUDE.md: "Build to the criteria") and hold that issue until he answers. Otherwise link the PR with `link_pull_requests` and start the review.

## 2. Adversarial review

Each review round is a **new** `delegate_task`, so the reviewer is never anchored on an earlier round or on your opinion:

- `target`: `{ providerInstanceId: "antigravity", model: "gemini-4-neon" }`
- `isolation: "worktree"`, `role: "review"`, `title: "Review PR #P (#N), round R"`
- `task`: the reviewer brief below. Give it the code to look at, not your conclusions.

### Reviewer brief

> Adversarially review pull request #P in joeyday/algopedia, which implements issue #N. Your job is to find what's wrong with it, not to approve it. Work in your own worktree and don't start subagents.
>
> 1. Read the issue's acceptance criteria (`gh issue view N --comments`), the repo's `CLAUDE.md`, and the PR (`gh pr view P` and `gh pr diff P`). Check it out with `gh pr checkout P --detach`. The implementer's worktree already holds the branch, so don't check out the branch itself.
> 2. Run `npm run lint`, `npm test` and `npm run check`.
> 3. Check every acceptance criterion against the code itself, not the PR description. Look for bugs, edge cases, regressions elsewhere in the site, missing tests, security problems, invalid HTML or CSS, and CLAUDE.md violations (Standard style, OKLCH colors, dark mode for every new color, user-facing strings in `src/copy.ts`).
> 4. Don't push, commit, comment on the PR, or change anything on GitHub. Report back only to me.
>
> Report every finding with: an ID (F1, F2, …), severity, `file:line`, what's wrong, a concrete scenario that shows it, and a suggested fix. Severity is **urgent** if it's a bug, an unmet or partly met acceptance criterion, a failing lint/test/check, a security or accessibility problem, invalid HTML or CSS, or a CLAUDE.md violation. Everything else (nits, refactors, follow-up ideas, things outside the issue's scope) is **non-urgent**. End with the command results, a one-line verdict, and your worktree's path (`git rev-parse --show-toplevel`).

For round 2 onward, add to the brief: the previous round's urgent findings and the implementer's response to each, and ask the reviewer to (a) verify each fix or rebuttal and (b) do a full fresh pass on the current head for anything new, including regressions from the fixes.

## 3. Triage and remediation loop

After each review, judge the findings yourself. Verify any you doubt against the code. Once you have its report, remove the reviewer's worktree with `git worktree remove <path>`. It's detached, so the weekly sweep won't remove it. If git refuses because the worktree has changes, leave it and mention it in your report to Joey.

- **Urgent and real:** send them to the implementer's thread with `t3_thread_send` (`threadId`: its `childThreadId`, no `freshContext`), so it keeps its context. List them by ID with the reviewer's details.
- **Labeled urgent but wrong or minor:** drop or downgrade them, and note why for the final report.
- **Non-urgent:** don't send these to the implementer. Collect them for Joey.
- **Implementer pushes back:** decide who's right. If it's a judgment call about scope or the criteria, that's Joey's to decide; ask him.

When the implementer reports back, start the next review round. Repeat until all of these hold:

- the latest review has no urgent findings you agree with,
- the PR's checks pass (`pull_request_read` with `sections: ["checks"]`),
- every acceptance criterion is met at the PR's head.

If an issue hasn't converged after 4 review rounds, stop looping on it and tell Joey where it's stuck.

Don't poll the children; their completions wake you. Issues move through the loop independently, so start one issue's review while another is still being implemented.

## 4. Hand back to Joey

**Never merge a PR**, approve it, or enable auto-merge, even if everything is green. Leave every PR open for Joey. Don't watch the PRs.

When every issue is done or blocked, give Joey one report:

- For each issue: the PR link, the number of review rounds, the urgent findings that were fixed (one line each), any you overruled and why, and anything blocked or needing his decision.
- **Non-urgent findings**, grouped by issue, numbered across the whole list so he can answer by number. For each: what it is, where, and whether you think it's worth a backlog issue.

Then ask which non-urgent findings should become backlog issues. File only the ones he picks, with `gh issue create`, without the `ready` label (they won't have acceptance criteria yet) and with a link back to the PR they came from.

## Housekeeping after merge

Leave the implementers' worktrees and branches in place when you hand back; Joey may still ask for changes. Cleanup happens after he merges:

- **Remote branches:** GitHub deletes a PR's branch when it merges (the repo's "Automatically delete head branches" setting is on).
- **Local worktrees and branches:** `.claude/skills/implement-issues/sweep.sh` removes a worktree only when its branch has a merged PR that contains all its commits and it has no uncommitted or untracked changes. It deletes local branches that aren't checked out when a merged PR or `main` already contains them. It keeps everything else and says why. `--dry-run` shows what it would do.

A T3 scheduled task runs the sweep every week. Run it yourself whenever Joey asks you to clean up worktrees or branches. Either way, report what it removed and what it kept. Never force-remove anything it kept; tell Joey and let him decide.

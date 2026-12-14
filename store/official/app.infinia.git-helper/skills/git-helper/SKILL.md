---
name: Git Helper
description: Commit messages, commit splitting and recovery from common Git mistakes.
---
# Git commit and branch playbook

## Writing commit messages

- Subject line: imperative mood ("add", not "added"), at most 72 characters,
  no trailing period. Say what the change does, not how you feel about it.
- Body: wrap at 72 characters, explain **why** the change is needed and any
  trade-off a reviewer cannot see from the diff. Blank line between subject
  and body.
- One logical change per commit. If a commit needs the word "and" in the
  subject, split it.
- Reference the tracking issue in the trailer lines (e.g. a final
  "Fixes: #123" line), not in the subject.

## Splitting commits

- Stage selectively: `git add -p` walks a file hunk by hunk; `git add -i`
  groups changes across files. Commit each logical step separately.
- Mixed formatting + behaviour changes: commit the pure formatting or rename
  changes first, then the behaviour change. Reviewers can then diff meaningfully.
- To undo a staged hunk: `git restore --staged <file>` unstages the whole
  file, `git restore --staged --worktree` also drops the edit (careful).

## Recovering from common mistakes

- Committed to the wrong branch, not pushed: `git switch <right-branch>`,
  then `git cherry-pick <sha>`; on the wrong branch
  `git reset --hard HEAD~1` (only when the commit is nowhere else).
- Wrong last commit message, not pushed: `git commit --amend` (add `--no-edit`
  to keep the message and only fold in staged files).
- Wrong last commit, already pushed and others may have built on it:
  `git revert HEAD` — a forward fix, never a forced rewrite of shared history.
- Committed a secret: rotate the secret first, then rewrite history
  (`git filter-repo` or interactive rebase) and force-push with coordination.
- Detached HEAD exploration: `git switch -c <new-branch>` to keep the work,
  `git switch -` to go back.
- Conflict in the middle of a rebase: resolve, `git add <files>`,
  `git rebase --continue`; bail out entirely with `git rebase --abort`.
- Deleted a branch by mistake: `git reflog` finds the sha, then
  `git branch <name> <sha>`.

## Branch hygiene

- Short-lived branches named by topic (`feat/…`, `fix/…`), rebased onto the
  base before opening the review: `git fetch origin && git rebase origin/main`.
- Delete a merged branch: `git branch -d <name>` (safe: refuses unmerged).

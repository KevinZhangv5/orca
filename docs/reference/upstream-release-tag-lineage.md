# 上游 release tag 不是一条线

Upstream `stablyai/orca` cuts each release tag from a different point on `main`.
Consecutive version numbers are routinely **not** ancestors of each other.

Measured at `v1.4.184`:

```
$ git merge-base --is-ancestor v1.4.183 v1.4.184   # fails
$ git rev-list --count v1.4.183..v1.4.184          # 86
$ git rev-list --count v1.4.184..v1.4.183          # 29   ← both directions
```

Two PRs that shipped in `v1.4.183` (#14258 agent-TUI goldens, #14260
source-control goldens) are in neither `v1.4.184` nor `origin/main` — upstream
dropped that line afterwards.

## 为什么这会影响合并

This fork's `local/master` already carries `v1.4.183`. Merging `v1.4.184` sends
the three-way merge base back to an older common ancestor, so **everything
`v1.4.183` introduced looks, to Git, like a change this fork made locally.**

The merge itself is fine — the base is computed correctly and the merge always
completes. What breaks is _judgement_, in two places:

### 1. Git's clean auto-merge can still be wrong

Two release lines editing adjacent regions of one file merge without a conflict,
and both edits survive. At `v1.4.184` that produced duplicate `const` bindings in
`config/scripts/package-electron-runtime-contract.test.mjs` — a syntax error that
kept the whole test file from loading.

None of it appears in the conflict list, so a resolver working from that list
never looks there.

**Guard:** `merge-upstream.mjs` runs `pnpm exec oxlint` once the tree is
conflict-free and refuses to commit while it fails; the report goes into the next
round's brief. `oxlint` reports redeclarations as errors, in seconds. It
deliberately does _not_ run `pnpm run lint`, whose seven further gates carry
pre-existing warnings that would keep the check permanently red.

### 2. "We have it, they don't" is ambiguous

Facing an add/add hunk, three cases look identical:

| Case                                       | Correct handling                                      |
| ------------------------------------------ | ----------------------------------------------------- |
| This fork wrote it                         | keep                                                  |
| It came from another upstream release line | usually keep, then check its references still resolve |
| Upstream deleted it on purpose             | follow the delete                                     |

**Guard:** `describeMergeLineage()` compares the tag the branch already carries
against the merge target before the merge starts, and `buildLineageSection()`
puts the finding in the conflict brief with the rule: keep by default, verify the
files/scripts it references still exist, and prefer the union on add/add.

## 人工合并时

Same rule. Before deciding a hunk, check whether the previous tag is an ancestor:

```bash
git merge-base --is-ancestor <previous-tag> <target> && echo linear || echo diverged
git log --oneline <target>..<previous-tag>    # what we carry that the target lacks
```

And when the merge lands, run `pnpm exec oxlint` before committing — the defect
it catches is not in any conflict.

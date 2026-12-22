# Test split (22 December 2026)

Muhlis's decision, same rule in mbse-tool and payanda-platform (details in Turkish: payanda-platform `docs/devir/test-ayrimi.md`): the same tests do not run again and again; local and PR tests are split, total coverage stays the same; fixes from live are collected into as few PRs as possible.

| Where | What | When |
| --- | --- | --- |
| Local, day to day | Only the packages the commit touches: the husky hook runs `scripts/test-touched.sh --staged`; by hand `sh scripts/test-touched.sh` (against origin/master and the working tree). shared-types, lockfile and root config touch every package. | Every commit |
| Local, before a release | The full suite: `bash scripts/dev-setup.sh --check` (what CI's `test` runs) | Once a day, right before the release command |
| PR CI | `test`, `build`, `pilot`, `secrets`: the single gate | Every PR |
| master | If the merged tree is the tree that passed in the PR, `test`, `build` and `pilot` are skipped and `deploy` runs. If another PR landed in between the tree differs and everything runs again. `secrets` always runs. | Every merge |

How: when a PR is green the `kanit` job leaves an artifact `ci-tree-<git tree hash>` (14 days); on master the `karar` job looks for the merged commit's tree hash. Not found or API error means run everything. `deploy` accepts skipped jobs and refuses failed or cancelled ones.

Fixes: collect findings from live (shadow comparison, health) in one fix branch and send one PR; scan the repo examples through the pilot view and the contract locally before a release, so an edge case is not found on production.

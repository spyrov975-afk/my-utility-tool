# TreeClasp

**Tie your test result to the exact Git working tree.**

![TreeClasp example: capture a test, verify freshness, detect an edit](docs/treeclasp-preview.svg)

An agent tells you “all tests pass.” Then it edits another file. Did those tests cover the code you're about to merge? TreeClasp takes a compact fingerprint of your Git HEAD, staged changes, and current file bytes. Optionally run one explicit check, record its result and detect changes during that check. Verify later without running any receipt-provided commands or uploading your code.

```
$ treeclasp capture -- node --test
Receipt saved: …/.git/treeclasp.json
# TreeClasp
…
$ treeclasp verify
FRESH — HEAD, index and worktree match. Not a proof of check execution.
# edit a tracked file
$ treeclasp verify
STALE — changed: tree
```

A receipt is **not** a signature, trusted attestation or proof that the application is correct. It is a reproducible local freshness check. You can create a false receipt or choose a meaningless command; use trusted CI for independent evidence.

## Install

Node.js 20+, Git 2.31+, no runtime dependencies. Clone the repository and install a local package (no registry account required):

```sh
git clone https://github.com/spyrov975-afk/my-utility-tool.git treeclasp
cd treeclasp
npm pack
npm install --global ./treeclasp-0.1.0.tgz
```

Or run `node /path/to/treeclasp/bin/treeclasp.js` directly. This v0.1.0 is distributed as GitHub source. It is not yet published on the npm registry.

## Use

Run inside the project you want to fingerprint (not necessarily its root):

```sh
treeclasp capture                         # snapshot only
treeclasp capture -- node --test          # optional explicit check
treeclasp capture --paths -- node --test  # optional per-file fingerprint manifest
treeclasp capture --timeout 60000 --label "unit tests" -- node --test
treeclasp verify                          # HEAD + index + worktree
treeclasp verify --json                   # machine-readable status
treeclasp show                            # Markdown report
```

The default JSON lives in the current worktree's Git metadata directory, so the receipt does not itself change the fingerprint. `--out /absolute/path/receipt.json` saves elsewhere (outside the repository or in a pre-existing ignored path). Pass that path to `verify` or `show`. Keep the path somewhere safe rather than overwriting project files. The command runs in your original working directory, without a shell. On Windows use `node --test`, or explicitly choose your shell for scripts that require it (e.g. `cmd.exe /d /s /c "npm test"` only if you trust the exact script).

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Fresh receipt, successful check, or successful capture without a check |
| 1 | Stale verification or failed optional check |
| 2 | Invalid input, failure to snapshot, or observed worktree mutation during check |

`verify` checks freshness, not whether the optional check passed. Inspect the result and require successful capture separately. A check that changes the observed snapshot produces a receipt for the **post-check** state but marks `check.stable: false`, exits 2, and should not be relied on as evidence that the post-check state was validated. Tests that generate artifacts can use existing ignored output directories. Do not ignore meaningful source files merely to get a green receipt.

## Try it without installing

Once cloned, run `npm run demo` for a real temporary Git repository: capture a passing check, verify freshness, edit one file, verify stale. The demo cleans up after itself.

## In agent-assisted workflows

1. Let the agent implement changes.
2. Independently select an appropriate check: `treeclasp capture -- node --test`.
3. Review the diff, preferably with the actual CI logs.
4. Before review/merge, `treeclasp verify`. If stale, investigate and rerun capture. Save a Markdown copy to your trusted CI artifacts or review notes if desired.

The program never executes commands found inside receipts. It discards check output, executable path, argv and environment rather than exposing them in a shareable file. `--label` is an optional user-controlled annotation, so don't put a secret there. The file contains a commit ID, timestamps, aggregate counts, fingerprints, and optional check status; inspect it before sharing. By default file bytes and paths themselves are not included. Opt in with `--paths` to include the names and individual fingerprints of every scanned path and report added / removed / modified paths when verifying. Inspect that receipt before sharing: it exposes your repository layout. Hashes may still reveal whether guessed repository content matches.

Example instruction to a coding agent:

> After editing, run your test suite with `treeclasp capture -- node --test`. If capture exits nonzero, report why instead of claiming success. Do not modify files after capture. Before handoff, run `treeclasp verify`; if stale, repeat the check. Report the actual capture and verify exit codes.

For CI, capture and verify in the same checked-out workspace (a checkout on another runner may differ):

```yaml
- run: treeclasp capture -- node --test
- run: treeclasp verify
```

Use a trusted pinned install in CI. Default receipts omit path names; opt-in `--paths` manifests may expose repository layout. Keep those private unless reviewed.

## Library API

```js
import { capture, verify, formatMarkdown, snapshot } from 'treeclasp';

const receipt = await capture({ cwd: '/path/to/repo', argv: ['node', '--test'] });
console.log(formatMarkdown(receipt));
const result = await verify(receipt, { cwd: '/path/to/repo' });
if (!result.fresh) console.log(result.differences);
```

`capture({cwd, argv?, timeoutMs?, label?, includePaths?})` returns a serializable `treeclasp/v1` receipt. `snapshot(cwd, {includePaths?})` returns the same snapshot structure. `verify(receipt,{cwd})` returns `{fresh,differences,current}`. `formatMarkdown(receipt)` produces a report without executable commands or file paths. `defaultReceiptPath(cwd)` locates each worktree's Git metadata file.

## What it covers

- Exact HEAD commit identity, or `null` before the first commit.
- Git index stage records, including conflict stages and staged-only edits.
- Raw file bytes for tracked paths and untracked, non-ignored files; missing paths are recorded. Executable permission changes are covered where the filesystem reports them. Symlink targets are hashed as text, never traversed intentionally.
- Compact SHA-256 digests combining canonical sorted records. Separate component hashes tell you whether HEAD, index or worktree changed.

**Limits:** does not cover ignored data, external services, dependencies not in tracked/unignored files, runtime environment, reflogs or Git config. Submodules, nested repositories and certain special files are refused rather than silently omitted. Snapshot bounds: 50,000 paths, 100 MiB per file, 512 MiB total and capped Git output. Receipts are local-worktree fingerprints; line-ending normalization, executable bits, sparse checkouts and platform differences may cause changes across machines. For reliable results take snapshots in a quiet worktree; race checks are best-effort, not a sandbox or a solution to adversarial writers, transient modifications that are reverted between snapshots, or dishonest test scripts. A timeout signals the direct child process but is not a process-tree sandbox. Run only trusted commands and repositories.

## Develop

```sh
npm test
npm run demo
```

Tests create real temporary Git repositories and exercise staged, unstaged, untracked and ignored files; failed/timeout checks, symlinks, mutation detection, stale output and invalid receipts. CI tests on Linux, macOS and Windows (Node 20/22/24). If you find a reliability bug, share a minimal repo fixture that contains no sensitive source or secrets.

MIT licensed. See [SECURITY.md](SECURITY.md) for safe use and [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

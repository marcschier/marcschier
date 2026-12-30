# OPC rule review

Install the baseline independently of the OPC specification review canvas:

```powershell
copilot plugin install opc-rule-review@marcschier
```

For a bare skill, register the complete directory including `scripts` and
`scripts/shared`. Install `opcua-model-review@marcschier` only for the optional
model audit. Node 22+ is required. No npm dependencies, Publisher build, open
canvas or online service is required by the helper.

Examples:

- "Review all specs against rules.md without editing. Skip the model audit."
- "Use opc-rule-review to review and fix Part-A and Part-B. Check their models."
- "Check only Part-D against the numbered rules. Audit all repository models."

## Run a review

Resolve `$tool` to this package's `scripts\review.mjs`, `$repo` to the target
root, and `$ledger` and `$report` to private files outside that checkout.
Use a new ledger path in an existing directory. Never use a ledger supplied by
the target repository. Only one reviewer should write a ledger at a time.

```powershell
node $tool discover --root $repo
node $tool start --root $repo --state $ledger --spec Part-A --spec Part-B --models selected --authored source/Part-A/spec.md --authored source/Part-B/spec.md
node $tool next --root $repo --state $ledger
node $tool report --root $repo --state $ledger --report $report
node $tool status --root $repo --state $ledger
node $tool findings --root $repo --state $ledger
node $tool coverage --root $repo --state $ledger --spec Part-A --rule RULE-001
```

Replace repeated `--spec` with one name or `--all`. Use `--models skip`,
`--models selected` or `--models all` to record the user's choice; the agent
performs the optional model audit, not the script. Use `--rules PATH` for a
user-selected alternative to the root `rules.md`. `--authored` marks an exact
repository-relative Markdown path eligible for **proposed** corrections.
Other inputs are still reviewed. Use `--fix` at start only with edit permission.

## Batch report

`next` returns the current request or a final summary. Use the returned `id`
and `batch` unchanged. Write a UTF-8 JSON object to `$report`:

```json
{
  "id": "<review id>",
  "batch": "<batch id>",
  "results": [
    {"rule":"RULE-001","section":"s1","outcome":"violation","evidence":"The old term is used in the definition."}
  ],
  "findings": [
    {"rule":"RULE-001","file":"source/Part-A/spec.md","first":3,"last":3,"original":"old term","impact":"The term differs from the glossary.","replacement":"defined term","verification":"The glossary names the same actor; the error case is unchanged."}
  ],
  "exceptions": [],
  "notes": "Optional limitations."
}
```

Supply one result per assigned pair, using `section: "all"` for a global
check. `compliant` requires evidence and an exact `excerpt` of at most 500
characters for a local section. `notApplicable` and `unchecked` require a
reason in `evidence`. `violation` and `decision` require matching findings;
use `decision` when any finding for the pair has `decision: true`. Supply no
replacement for a decision. Each `original` must be unique in its inclusive
line range. For a literal match not covered by a finding, add its `id` and
`reason` to `exceptions`. An empty `findings` array does not establish coverage.
For more than 64 pairs, the first pass uses `section: "all"` for each
rule. For a restricted scope return `appliesTo` (an array of section IDs)
and `exclusionReason`; omit both for general or uncertain applicability.
In the section pass use `rule: "applicable"` for each section result and
actual numbered IDs for findings. Check all `applicableRules` and identify
any additional relevant rule. Global cross-checks and verification still
require a result for every rule.

Run `next` again after each report. The helper keeps separate ledgers in the
same state file and advances to the next selected specification automatically.

## Approved edits

When all reviews are complete, inspect `findings`. With fix permission, select
verified editorial corrections by their returned IDs:

```powershell
node $tool apply --root $repo --state $ledger --accept $firstId --accept $secondId
```

Application rechecks the inputs and original text. Writes are per file, not a
multi-file transaction. If a write fails, inspect the reported changed files.
After any change, retain the old record and start with a new ledger. Do not
reuse stale proposals.

## Maintenance

The bundled modules are generated copies of the canvas review engine. From
the marketplace checkout run `node tools\sync-rule-review.mjs` after shared
changes, then `node tools\sync-rule-review.mjs --check`. Run
`node --test skills\opc-rule-review\tests\review.test.mjs` for standalone checks.

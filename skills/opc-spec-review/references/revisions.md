# Revision and closure

Keep the review result separate from the revision plan. A finding establishes
evidence for a change; it does not authorize implementation or settle a
technical choice.

## Plan and approval

Map every finding to its proposed source change, affected artifacts,
dependencies, owner or decision, and checks. Order changes by dependency.
Separate editorial corrections from technical decisions and publication work.
When a decision needs the user, show each option as a before and after excerpt
of the actual text, so the first ask is concrete. Keep the finding IDs as an
enumerated list until the work ends. Each ID closes with evidence, is deferred
with the consequence of deferral recorded, or is blocked on a named external
action. State a blocker once, with what would unblock it, then finish the
unblocked work. Label an interim reply as progress and list the IDs still open.

Present the plan for approval before implementation unless the user has already
authorized those specific fixes. Read-only review, plan and removal-audit modes
leave sources and generated artifacts unchanged. Publishing and merging each
require explicit authorization; approving local edits does not authorize either.

Carry forward the separate PDF and Word choices from the review contract.
Neither format permits inspection or fixes by default. General fix approval
does not opt them in; Inspect only leaves files unchanged, and Inspect and fix
permits corrections only for the selected format. Reconfirm scope before a
proposed fix requires inspection or corrections in an excluded format.

## Implement at the source of truth

Apply approved fixes to authored sources, shared generators and gates,
examples, schemas, models or profiles as applicable. A generated-output-only
patch is not a fix. Preserve published identifiers, anchors, normative force,
permissions and exception conditions unless an approved technical change
explicitly accounts for compatibility.

Apply the packaged
[specification prose guidance](specification-style.md), including its
information-preservation safeguards, to each specification rewrite.
For companion guide work, apply the
[implementer guide workflow](implementer-guide.md); its writing companions
apply only to that document, not specification prose or review reports.
Use `drawio-skill` for editable figure work. Reuse the `opcua-model-review`
ledger only when the user opted into that audit. Recheck that editorial substitutions preserve the actual actor,
action and evidence level.

Check free space before a large write or generation. After a failed write, list
zero-byte and partial tracked files; restore an unchanged file from the base and
rebuild a file that held uncommitted edits by replaying the edits you recorded
for it.

A defect owned by the pinned renderer or a shared template belongs in its
owner's tracker. Reproduce it on the pinned version and record the version, a
minimal reproduction and a workaround. Search the tracker for duplicates and
file where the user directs. Report any assignment right you lack. When the
renderer's source repository answers 404, assume missing access and reproduce
from the pinned build. When the user declines a repository-level workaround,
keep the finding open with that decision recorded; do not apply the workaround
to generated output alone.

## Compose approved model tables

When bindings and regeneration are authorized, use the repository's documented
Publisher command and pinned tool version. Verify support for the intended
table forms; when the pin cannot perform the required rewrite, report the
tooling dependency rather than silently upgrading it or inventing syntax.
`compose` writes source Markdown and can update anchors, citations, namespace
entries, and figure outputs. Account for all affected paths in the approved
scope before running it; a table fix does not authorize unrelated rewrites.

1. Establish the correct model facts and resolve each table's type. Correct an
   erroneous NodeSet only when that model correction is authorized; do not
   regenerate a known model error into the document.
2. Add or correct `defines=<Type>` on eligible definition captions and use
   `datatype=<DataType>` for field tables. Preserve justified unbound tables.
   Record authored descriptions and other editorial content before composition.
3. After the safeguards establish ownership and persistence, run the documented
   `compose` invocation for supported model-derived tables. Inspect anchor and
   citation changes, honoring approved `anchor=keep` exceptions.
4. Inspect the complete diff, including changes outside the selected table.
   Confirm that descriptions, normative prose, table grouping, references, and
   Conformance Units are retained and agree with the model. In particular,
   verify that authored field Descriptions survive when the NodeSet lacks
   them. Stop and report unexpected writes or lost content; do not hide them
   with a generated-output patch.
5. Run the documented `compose --check`, then render and validate through the
   repository's established publication commands. Inspect affected HTML tables
   and citations, reopen changed coverage cells, and review prose and model
   semantics separately. Use the check after composition to verify that the
   source no longer drifts from the model, not as proof of publication quality.

Read-only, plan, and removal-audit modes recommend these steps but do not
execute the writing command. Preserve the format choices and approval
boundaries established above.

## Information-preservation audit

Compare against the fixed base selected in the review contract, not a moving
working-tree snapshot. Account for every useful deleted fact, requirement,
example or explanation:

| Disposition | Evidence needed |
|---|---|
| Moved | Exact destination containing the information |
| Duplicate | Retained authoritative location and equivalent meaning |
| Superseded | Approved reason and replacement contract or explanation |
| Intentional removal | Explicit approval and effect on readers or implementations |

Classify informative implementation explanations separately from normative
contract facts using the [implementer guide workflow](implementer-guide.md).
Before removing connecting context, apply the user's
[informative-context decision](specification-style.md#informative-context).
Track context retained in specification subsections separately from
developer-guide teaching, and preserve the original while a choice is pending.
Preserve useful removed explanations in the adjacent guide and record their
exact destinations; a guide-only destination cannot close a normative loss.

For a removal audit, report accidental loss without editing. In approved-fix
mode, restore accidental loss before closing the change. Check small operational facts as well as major requirements, including actor
names, timing, defaults, failure behavior and Optional qualifications. A
shorter rewrite does not justify deletion.

A merge or conflict resolution is also a removal source. After resolving
conflicts, compare the result with both parents and give every requirement,
assertion or example the resolution dropped one of the dispositions above.

## Regenerate and verify

Discover this repository's dependency order and gates; do not assume one
specification family's command names apply everywhere. Regenerate all dependent
artifacts after approved source changes. Where the repository derives a
requirement ledger and CTT cases, regenerate both after normative edits and
update exact-profile reconciliation expectations. Register each new check in
every list that enumerates checks, such as runner target lists and workflow
steps, and confirm it by diffing the test files against those lists. Group
approved edits into batches by dependency level and run one integrated
regenerate, render and reread cycle per batch.

A check present in the repository is not evidence that CI ran it. Confirm that
the publication workflow invokes each applicable gate after rendering and before
commit or upload, and inspect uploaded artifacts for the sidecars those gates
create. Record local and CI results separately.

Check generation determinism before running gates that regenerate files, so
those gates cannot hide stale checked-in output. Rerun the determinism check and
the full gate after any merge or rebase that brings in generator changes.
Serialize commands that rewrite tracked fixtures; never run those tests
concurrently. After a gate rewrites tracked files, classify each diff as content
or line-ending-only, restore the line-ending-only files to the base bytes, and
write edits in the repository's line-ending policy. Preserve explicit failure
output and address the cause rather than masking it with a successful fallback.

Render and reread changed clauses, their neighboring explanation and cross-part
references. Reinspect affected figures. Repeat uncovered or changed
passes until every in-scope clause and figure is accounted for, each defect is
fixed or explicitly deferred, and the ledger refers to the current composed
output.

## Final information-preservation audit

This is a mandatory final review step after drafting or rewriting and after
the last authorized regeneration, before reporting completion. Apply it to
proposed text in plan or findings-only mode as well as to applied changes.
Read-only work compares evidence without editing or running writing commands.

Compare the fixed pre-change baseline and its information inventory with the
final text and current in-scope publication, not just the last rewrite batch.
For new drafting, use the agreed source inputs and requirements as the
baseline; if baseline evidence is unavailable, report the audit incomplete
rather than claiming nothing was lost. Reconcile every useful fact, definition,
distinction, mapping entry, table fact, example and requirement, including
negative contracts, conditions, normative strength and release disclosures.
Check retained meaning and scope as well as presence. Follow the
information-preservation dispositions above and the safeguards in the
integrated specification prose guidance.

Record each baseline item, its final accessible rendered home or exact
applicable normative reference, or its approved removal disposition, with
located evidence in an authorized review artifact. For proposals, record the
intended home separately from verified publication evidence; do not claim
unapplied text was published. Account for cross-part references and generator
ownership. A guide, chat explanation, passing build or reader acceptance does
not replace retained specification content or prove semantic completeness.
Separately reconcile useful informative material with its verified
`implementer-guide.md` destination and developer-reader outcome under the
[guide workflow](implementer-guide.md). Missing guides, stale examples or
unreviewed informative destinations leave that guide work incomplete, even
when the normative inventory is intact. Keep guide acceptance separate from
specification acceptance.
For user-selected informative subsections, record the retention decision and
check the current publication's explanation, examples, diagrams and transitions
by reading the specification forward without the guide. Missing context for
the unchanged specification audience is a comprehension gap even when every
normative statement survives. Informative labels must not downgrade obligations.

Report unresolved loss or missing evidence and withhold completion or acceptance.
In approved-fix mode, restore accidental loss within scope; otherwise report it
and seek the needed authorization or technical decision. Any correction
requires affected validation and reading again, then another final audit.
Record the baseline and final revisions or hashes, dispositions and audit
outcome in the final report. A completed audit can account for approved
removals; do not describe them as unchanged information.

## PR feedback and authorized publication

For PR feedback, map each thread and each review body to its finding, decision,
source change and verification. Treat a reviewer's technical proposal as
evidence to assess, not automatic authority to change the contract. Reply in
the existing thread with the action actually taken. Resolve only after the fix
is verified; leave unresolved technical decisions open with the reason.

Before publishing, reconcile the staged set (tracked changes and untracked
files) with the authorized scope and name each exclusion with its reason. Scan
added archives for integrity and credential content, and confirm that the
remote tree holds every artifact the PR text cites.

After an authorized push, confirm that the remote head equals the commit you
pushed, then poll that revision until a CI conclusion exists and inspect it. A
watcher exiting successfully is not evidence that CI passed.
A check list that stays empty means no CI ran: name the cause, such as a
conflicting PR that suppresses pull-request workflows or a path filter, and
report no conclusion. Report failed, pending, skipped or unavailable checks
explicitly.
After each push, re-read every review body as well as the threads, because a
re-review can post findings without a thread, and report any re-review still
pending. Never infer publication approval or certification from green CI.

Close with the implemented and deferred finding IDs, current source and render
revisions, validation evidence, removal dispositions and remaining decisions.
Do not present a partially reviewed release set as ready.

# OPC specification review canvas

Review the Publisher's rendered specification in Copilot as readers will see
it. Check the wording, tables, figures, and links in context, then leave feedback
on a selected passage. Drafts stay local. With **Auto-address local** on,
saving a comment can trigger a local source edit, never a GitHub write.

## Open the review

Follow the [Copilot app installation guide](https://github.com/marcschier/marcschier/tree/main/extensions#install-the-opc-specification-review-canvas),
then ask Copilot to open `opc-spec-review` in a local project session for the
specification repository. To start on a specific document, name it in the
request, for example `WoT-Binding`.

A PR is optional for a local review. The canvas keeps an existing link.
Otherwise it tries the PR supplied by the session (`prUrl` on open or the
session's remote PR metadata), then the current branch on GitHub `origin`,
its tracked `origin` branch, and finally an exact match to the local commit.
If several open PRs match, select one and confirm. If none match, you can
still review locally or link an open PR by URL. Linking never changes the
checkout, posts drafts, or pushes commits.
Open the PR dialog from the upper-right button. It shows **No PR linked** or
the linked number, such as **PR #42**. Switching specifications in the same
checkout and branch keeps the linked PR and builds the selected preview.
Drafts, proposed changes and review progress stay with each specification.
If older reviews link to different PRs, the canvas keeps those links separate.
Link an unassigned specification explicitly in that case.

The preview and **PR base diff** show your local files, including uncommitted
edits. Open the PR dialog to see whether the checkout matches the PR, is
ahead, behind or diverged. If Git lacks the PR commit, the relationship may
be unknown. Choose **Sync with PR** to ask the owning session to fetch and
compare the confirmed revision. It may fast-forward a clean, behind checkout
only. It must ask before reconciling local edits, unpublished commits or
conflicts. Check **Activity** for the result. After a verified sync, the
canvas refreshes the discussion and rebuilds unless that would interrupt
editing or the diff view. You can use **Rebuild HTML** when ready.

The checkout needs Git, the .NET SDK, and the repository's pinned
`Opc.Ua.SpecificationPublisher` tool. Run `dotnet tool restore` at the repository
root if the tool is missing. The canvas requires `source/<spec>/manifest.json`
and a Publisher `.stsmap.json` file using schema 1. It does not substitute a
generic Markdown preview when the Publisher or map is unavailable. To use
GitHub features, sign in with the GitHub CLI (`gh`) on the same host.

## Read, comment, and share feedback

1. **Read the rendered document.** Pick a document in **Specification** and
   use **Rebuild HTML** when you want to see source changes. After following
   a link within the document, use **Back** and **Forward** to return to your
   reading position. The current document and PR base diff keep separate
   histories. Open **More tools** → **Find**.
   Use **Find next** or Enter to highlight and center the next match, and
   **Find previous** or Shift+Enter to go back. Both directions wrap around.
   Drag the pane splitter or use its arrow keys to make room for the
   document or comments.
2. **Draft a comment.** Select a passage, then right-click and choose **New
   comment** or press Ctrl+Alt+M. You can also focus a section and press the
   shortcut. Explain what's unclear or what should change. **Save draft** or
   Ctrl+Enter saves locally; Escape returns to the document without saving.
   You can keep commenting when **Source changed** appears. The canvas saves
   your original quote and maps it to the current Markdown separately. It
   follows known edits and looks for a unique match in context after outside
   changes. If it cannot place the comment, find it in **All threads** and
   choose **Thread actions → Re-anchor**. Rebuild before editing text directly.
3. **Follow the discussion.** In **Comments → Options**, **In context** shows comments alongside their
   anchors. Use **All threads** to find resolved or unplaced comments.
   Click a comment or choose **Show in document** to jump to its passage.
   If the button is disabled, the current preview has no matching anchor.
   Use **Refresh GitHub** on a linked PR to load the latest discussion and
   verify pending GitHub actions.
4. **Share feedback when ready.** Check the linked PR or choose **Link existing
   PR** and confirm the target. Stage the drafts you want to share,
   then use **Post feedback** in **Pull request**. Choose an eligible draft,
   check its placement, and confirm. When bulk submission is enabled, you
   can choose all eligible drafts to post as a `COMMENT` review. For feedback
   that cannot go inline, use **Post conversation note** and review the quoted
   passage before posting. The canvas cannot approve a PR or request changes.

## Address feedback and edit the specification

If your role is to report findings, you can stop after sharing feedback. If you
are also responsible for making changes, use the canvas to propose, inspect,
and apply edits:

1. **Address a batch.** Choose **Address all open** or **Comments → Options → Address selected** to ask
   Copilot once, even before you have a PR or a change commit. Review the draft
   reply on its comment and click **Review change** to inspect the proposed Markdown.
   Apply an edit there or use **Apply all changes** for the pending set. Changes beyond the comment's
   context, such as section edits or reordering, remain pending while ordinary
   changes are available. Review and approve each larger proposal separately.
   When a publication edit also needs a companion change, such as fixing an
   implementer guide link, the approval lists every path, reason for each
   related file, and diff. Related files must be tracked authored Markdown
   under `source/`, `docs/`, or at the repository root, not generated output,
   editorial guidance, or another specification. If a related file changes
   after staging, request a new proposal.
   Verified, non-overlapping proposals shift when the canvas applies an edit.
   GitHub's original thread position stays unchanged. Neither asking
   nor applying commits, pushes, or posts anything. Use **Publish source edits**
   separately to authorize committing and pushing accepted edits.
2. **Reply, then resolve.** For a linked PR batch, review and edit the prepared
   replies and approve them together. Replies go to their original GitHub
   threads; replies that have no remote root stay local. A reply claiming a
   fix is held until the accepted source is verified at the linked PR head.
   Use **Resolve** or **Unresolve** next to **Reply** on the comment. Resolving
   collapses the thread; unresolving expands it. For linked GitHub threads,
   these actions require GitHub permission. The canvas updates the affected
   comment once GitHub confirms the change, without reloading the discussion.
   Unposted drafts resolve only in the canvas. A one-shot request alone never
   resolves a thread.

### Address local comments automatically

Check **Auto-address local** in place of **Address all open** to let Copilot
work through existing and new local review comments for this specification.
This authorizes the canvas to apply verified changes without a separate
confirmation, including structural edits, marked rules and required changes
to permitted related files. The canvas resolves comments after the edits
land. It leaves questions, blocked requests and ambiguous passages open.
It doesn't apply unrelated pending proposals or act on GitHub threads.

Automatic edits leave your page, selection and open draft in place. Choose
**Rebuild HTML** when ready. The canvas groups changes to comments and
doesn't repeatedly prompt for an unchanged blocked request. Add a reply or
re-anchor to supply new information. Uncheck the box, switch specifications
or close the owning panel to stop automatic work. Restarting the extension
doesn't restore permission. Use **Undo last edit** to reverse a local write.

If no PR exists, you can keep drafting or choose **Open draft PR**. The canvas
asks you to review the base, topic branch, and included commits and to authorize
any push. It does not include uncommitted changes.

For a quick wording edit, select plain text within one rendered paragraph,
right-click, and choose **Edit text here**. **Save edit** (or Enter) writes the
replacement to local Markdown and rebuilds the preview; **Cancel** (or Escape)
leaves the source unchanged. The edit can be undone and is not published.
Only exact source matches can be edited in place. Generated text and the
PR-base redline remain read-only.

Right-click a selection for **Edit Markdown** or **Ask Copilot**, or click the
Publisher's source pencil to open the contextual Markdown editor. Questions and rewrite requests start a
private comment where you can ask follow-ups or request a change from an answer.
These conversations are never staged for GitHub. Standalone manual drafts and
repository operations remain in **Activity**. **Undo last edit** protects
intervening edits. **More tools** contains search, diagnostics, help,
and opening another repo or PR in its own session. The **Dark mode** setting
applies to the canvas and its preview, and carries over to new canvases and
sessions using the same installation. If the setting cannot be saved, it
still applies to the open canvas.

## Review tracked changes

Choose **View → PR base diff** in a linked review to compare the current checkout,
including uncommitted edits, against the PR's live base commit. In the rendered
redline, deletions are struck through and additions are underlined. Choose
**Current document** to leave the redline. This is separate from **Tracked changes**,
which shows proposed edits. Select text and use **New comment** or Ctrl+Alt+M
on either side of the redline. Deleted and mixed passages retain their quote
and base revision; they don't point at guessed current text. You can't edit
source directly in this view. It needs a local copy of the base commit and
that commit's published STS artifact. When the Publisher builds multiple
parts together, the canvas uses `output.sts` in the selected specification's
manifest to identify its artifact and retains the other parts for cross-references.

The comment pane remembers its view, filter, and sort order for each
specification. Choose document order, newest first, or oldest first.

Choose **View → Tracked changes** to show proposals in the rendered document.
Open **Review changes** from the toolbar, a comment, or a marked passage.
The review window shows the current and proposed Markdown side by side, or
stacks them in a narrow canvas. Edit the proposed text and use **Previous**
or **Next** to review other proposals, including changes with no rendered
anchor. **Close** leaves the proposal pending and keeps your wording changes
for this open canvas. **Apply locally** writes the displayed proposal to
Markdown; **Reject proposal** leaves source untouched. The preview rebuilds
once when the window closes if you applied any edits. The window closes
automatically once all its proposals have been reviewed.

**Apply all changes** reviews the pending suggestions for the current
specification in one confirmation. It applies individual changes before complex
groups and continues past conflicts. It resolves the originating comments and
checks other open local comments against the applied edits. Copilot must cite
an actual change and explain how it fully addresses the discussion. Linked
GitHub resolutions for directly applied proposals require the confirmation.
No source is published and no replies are posted. Bulk apply uses the staged proposals;
to apply wording you edited in the review window, use **Apply locally** there.

If changes conflict, **Apply all changes** queues a follow-up even when
**Auto-address local** is off. The canvas applies verified repairs only within
the original approval. It won't overwrite a competing edit. If a request is
blocked, review the remaining proposals and request fresh wording or retry
**Apply all changes**. **Cancel follow-up** stops pending work, not edits
already applied.

An agent can use `change_review_context` to get the current fingerprint and
authored paths, then `stage_change` with that fingerprint, an explanation, and
exact, uniquely matching `before` text with its `after` replacement. Stage each
independent edit separately, and submit dependent edits together in one call.
Standalone suggestions stay staged until you approve them.

## Check a specification against the rules

Use **More tools** → **Rule check** → **Validate rules** once. The canvas
queues several Copilot requests in the current session. **Pause** keeps
completed checks and findings. **Resume** continues the outstanding batch
if the source and rules still match. The canvas saves progress locally after
each report. Reopening after an interruption does not grant edit permission
or start another request. **Close** hides the drawer; **Clear** discards
results, not edits or proposals already staged.

The canvas reads complete `### RULE-001: Title` blocks in `rules.md`,
including exceptions after examples. It inventories Markdown and structured
source files in the selected specification, including unmapped guides,
conformance text, examples, manifests, profiles and relevant model files.
It splits Markdown at headings and divides long sections and data files into
smaller ranges. Uncommitted changes are included. If someone changes a source
or rule outside the check, rebuild and validate the new inputs.

The first pass groups rules by topic. For more than 64 rule/section pairs
it records one assessment per rule with the applicable sections and reasons
for exclusions. Uncertain scope stays broad. A literal match or finding
keeps the section in scope for that rule. The second pass reads each section
once against its applicable rules, without supplying earlier findings. A
section verdict covers the group, not each rule separately. Findings always
identify the actual rule. Smaller reviews retain individual pair verdicts.
A third pass compares
requirements, tables, examples and other files. The final pass challenges
clean results, reviews earlier findings and looks for repeated excerpts.
These are separate passes in one session, not independent reviewers.

Use **Coverage** to inspect each rule's verdicts and evidence. A compliant
section needs a matching source excerpt. A rule that doesn't apply needs a
reason. Missing checks, unsupported excerpts and unaccounted literal matches
are retried up to twice. If two successive reports complete no checks, the
canvas pauses instead of continuing to spend requests. If gaps remain after
retries, the review is **Incomplete** and
**Prepare fixes** stays disabled. Complete coverage does not guarantee that
every semantic violation was detected.

The canvas searches for literal `**Before:**` examples. Rules can also
include `**Forbidden:** old term` or `**Capitalization:** Server` on separate
lines. The latter finds case variants, not correctly spelled `Server`.
Each match needs a finding or an explained exception. These fields are
literal text, not regular expressions. Hover over an underlined finding for
the rule number and title. Source-only or ambiguous findings stay listed
without a guessed highlight.

**Prepare fixes** stages proposed editorial corrections in **Tracked
changes**. Each includes a note on the counterpart and expected behavior
checked before proposing the edit. Identical edits are staged once.
Disputed wording, overlapping corrections and behavior changes stay marked
**Decision needed**. When the preview rebuilds after accepted rule fixes,
the canvas rechecks changed sections and their affected references. It keeps
the evidence for unchanged sections.

**Automatically fix rule violations** is separate from **Auto-address local**.
Check it before **Validate rules** or **Resume** to allow local edits for that
run. At each verification batch the canvas applies matching, non-conflicting
single-line wording corrections in authored Markdown. It leaves changes to
requirements, identifiers, numbers, structure and unresolved decisions for
review. Automatic writes use the existing undo history and never publish.
The final targeted recheck is read-only, so a remaining issue cannot start
another edit cycle. Rebuild to see the updated document. Pausing or closing
the canvas ends automatic edit permission.

## Turn a comment thread into a rule

Check **Make this a rule** on an open thread, then address it in a batch. A
GitHub reviewer can do the same by putting `!rule` on its own line in an inline
comment or reply. Add `!rule: explanation` to clarify the request. Quoted and
fenced examples aren't commands.

The batch proposes a numbered rule under a topic in the specification
repository's root `rules.md`. Each rule states the issue, what to change, and
before and after examples. The batch also reviews the entire current
specification and proposes any matching changes in its authored Markdown.
Open **Review change** on the originating comment to inspect the proposed rule
and document changes together. The rule text itself is read-only in this window.
When rules in the same batch share an identical source edit, the canvas applies
that edit once. A later rule can still apply its other changes if they do not
conflict.
Apply the rule locally first. In a linked review, open **Review prepared
replies** on the batch to approve posting the saved rule to its original
thread. If the thread isn't on GitHub yet, its reply stays local.

To revise a saved rule, add a follow-up and check **Revise** on the same thread,
or put `!rule` in the follow-up. To refer to a rule by number, write
`!rule RULE-001` (using its actual number). The existing number is kept.
Reopen a resolved thread before addressing it again.

Rules apply to every specification in the repository. Canvas rewrites and
comment batches use the current `rules.md`; the source editor also shows it for
manual work. Read it when editing specifications outside the canvas. A new
rule reviews the open specification in that batch, not every specification at
once. Editorial rules don't override normative requirements.

## Placement and GitHub limits

- Inline submission currently requires an exact single added line in authored
  Markdown, a complete verifiable patch, and source matching the reviewed PR
  head. Markdown formatting, generated output, cross-block selections, and
  unchanged text outside diff hunks can still be commented on locally. To share
  a non-inline comment, explicitly post a **PR conversation note** after checking
  its quote and citation; it is not shown as a GitHub inline thread.
- If a local selection becomes ambiguous or the reviewed text changes, keep the
  original quote and re-anchor the draft manually. Outdated or deletion-side PR
  threads remain in **All threads** without a misleading current highlight.
- A GitHub response can be lost after a write succeeds. Refresh first; the canvas
  reconciles operation markers and account identities before it offers another
  write. It never posts an uncertain operation again automatically. If it cannot
  reconcile the outcome, check the PR directly.
- The adapter targets GitHub.com and your current `gh` account. The checkout's
  origin must match the PR head repository. If local `HEAD` differs from the
  live PR head, the discussion remains available in **All threads** without
  guessed inline positions. You can still address local drafts and compare
  against the PR's actual base. Posting, resolving GitHub threads and publishing
  require the PR branch and a matching head. A differently named worktree
  branch remains read-only on GitHub even at the same commit.
  Closed PRs are read-only. This extension does not edit the desktop app's
  native pending-review draft or take over pending reviews made outside the canvas.
- Bulk inline submission is **opt-in** (`OPC_REVIEW_ENABLE_BULK_SUBMIT=1` in the
  extension host environment). Enable it only for verification in an authorized
  disposable PR until live GitHub write behavior has been confirmed. In-diff
  context-line and multiline posting are not enabled.

## Storage and privacy

The canvas reads `artifacts/<checkout-and-branch hash>/state.json` on first use
and writes the migrated state to `state-v2.json` beside it. The original remains
available to the previous version; changes made in either version after migration
are not synchronized. Keep artifacts private: they contain draft comments,
question history, source excerpts, and undo content. Don't copy them when
installing or sharing the extension. Keep one active provider per checkout and
branch; if another process updates the store, reopen before making changes.

The page uses the pinned publisher's HTML, tables, figures, numbering and links.
Relative links to published `.json` and `.jsonld` files in a specification's
`examples/` directory open as text in the canvas, including links to sibling
specifications. Rebuild the preview if the publication is missing an example.
Use **Dark mode** in the toolbar to switch the canvas and rendered preview to
dark mode. Uncheck it for light mode regardless of the host or system theme.
Switching modes does not rebuild the preview or modify generated output, and
figures retain their original colors.
It blocks scripts and remote assets; GitHub credentials stay with the local CLI
and never reach the browser. The loopback server requires its per-panel token for
writes. Selecting text never sends it to Copilot. Saving a local comment sends
it for review only when automatic review is on. Apply all can also send open
local comments and accepted edits to Copilot for verification.

## Development

Run `node --test workspace.test.mjs browser.test.mjs` with Node 22 or later. The
browser regression uses Microsoft Edge on Windows by default; set
`REVIEW_TEST_BROWSER` to another Chromium executable if needed. Tests use synthetic
specification data and mock GitHub. `node demo.mjs` starts an interactive synthetic
preview on loopback; use `node demo.mjs --rule-check` to try the rule-check
workflow with mock findings. Stop it with Ctrl+C. The demo does not connect to GitHub or
Copilot or read the installed extension's state.

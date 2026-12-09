# OPC specification review canvas

Review the actual publisher-rendered specification in Copilot. Select a passage,
leave a comment in its margin, and address a set of threads in one Copilot run.
Working drafts, PR comments, approved source edits, and resolved threads have
separate states.

## Install

Install the extension in **User** scope from:

> https://github.com/marcschier/marcschier/tree/main/extensions/opc-spec-review

Open an isolated project session for the specification repository and ask
Copilot to open `opc-spec-review`. To start on a specific document, pass
`{ "spec": "WoT-Binding" }`.

The host provides the Copilot SDK. The repository needs Git, an authenticated
GitHub CLI (`gh`), the .NET SDK, and its restored, pinned
`Opc.Ua.SpecificationPublisher` tool. The canvas requires `source/<spec>/manifest.json`
and publisher `.stsmap.json` schema 1. It does not substitute a generic Markdown
renderer when the publisher or map is unavailable.

## Review a specification

1. **Read and comment.** Right-click selected text in the rendered page and choose
   **New comment**, or press Ctrl+Alt+M. You can also focus a section or place
   the caret in it. Ctrl+Enter saves the draft locally; Escape returns to the
   document. The canvas confirms the save when it reaches disk and refreshes the
   comment list separately. Switch between **In context** for margin notes and **All threads**
   to see resolved or unplaced threads. Anchored comments follow document order;
   unplaced threads and batch controls come after them. Use the chevron to
   collapse a comment to a one-line summary or expand it again. Click the comment
   body or choose **Show in document** to jump to its anchor. If the current preview
   has no matching anchor, the button is disabled. Hover over a button for help.
   The pane splitter supports both pointer and keyboard resizing. Use **Find next**
   or press Enter in the search box to highlight and center the next match in the
   rendered document.
2. **Link a PR.** After the first draft, the canvas suggests linking an existing
   open PR or opening a draft PR. You can defer this and address drafts locally
   first. Linking checks the checkout and PR head; it does not post. Opening a
   draft PR requires confirmation of the base, topic branch, and commits, including
   permission to push the selected topic commit if needed. No uncommitted changes
   are included.
3. **Stage and share.** Stage comments locally, then preview placement and confirm
   the GitHub write. With the default settings, use **Post this inline comment**
   in each eligible staged thread. **Submit review** sends eligible comments as one
   `COMMENT` review when bulk submission is enabled. GitHub reads and resolution
   state come from the linked PR; **Refresh GitHub** also reconciles completed
   writes and any uncertain responses.
4. **Address a batch.** Choose **Address selected** or **Address all open** to ask
   Copilot once, even before you have a PR or a change commit. Review the draft
   reply and proposed Markdown change on each comment. Apply edits separately
   or select compatible edits to apply together. Changes beyond the comment's
   context, such as section edits or reordering, remain pending while ordinary
   changes are available. Review and approve each larger proposal separately.
   When a publication edit also needs a companion change, such as fixing an
   implementer guide link, the approval lists every path, reason for each
   related file, and diff. Related files must be tracked authored Markdown
   under `source/`, `docs/`, or at the repository root, not generated output,
   editorial guidance, or another specification. If a related file changes
   after staging, request a new proposal.
   Verified, non-overlapping anchors and proposals shift when the canvas applies an edit. If the selected
   passage changed, re-anchor the local comment before asking again. GitHub's
   original thread position stays unchanged. Neither asking
   nor applying commits, pushes, or posts anything. Use **Publish source edits**
   separately to authorize committing and pushing accepted edits.
5. **Reply, then resolve.** For a linked PR batch, review and edit the prepared
   replies and approve them together. Replies go to their original GitHub
   threads; replies that have no remote root stay local. A reply claiming a
   fix is held until the accepted source is verified at the linked PR head.
   Use **Resolve** or **Unresolve** next to **Reply** on the comment. Resolving
   collapses the thread; unresolving expands it. For linked GitHub threads,
   these actions require GitHub permission. The canvas updates the affected
   comment once GitHub confirms the change, without reloading the discussion.
   Unposted drafts resolve only in the canvas. A completed batch never resolves
   a thread.

Use **Edit or ask** on a selection or click the publisher's source pencil to
open the contextual Markdown editor. Questions and rewrite requests start a
private comment where you can ask follow-ups or request a change from an answer.
These conversations are never staged for GitHub. Standalone manual drafts and
repository operations remain in **Activity**. **Undo last edit** protects
intervening edits. **More tools** contains preview rebuild, diagnostics, help,
and opening another repo or PR in its own session.

## Review tracked changes

The comment pane remembers its view, filter, and sort order for each
specification. Choose document order, newest first, or oldest first.

Open **Tracked changes** to review pending edits from comments, rewrite
requests, or a review agent. Mapped wording changes show deletions struck
through and additions highlighted in the rendered document. Use **Previous**
and **Next**, or right-click an inline change, to accept or reject it. When a
change cannot be shown safely inline (for example a heading, formatted block,
or linked file), the canvas shows a separate source diff beside its mapped
location and asks before applying the group. Changes without a mapped location
remain in the Tracked changes pane.
Accept writes locally; reject leaves the source untouched. Overlapping or
stale changes must be proposed again against current content.

**Apply all changes** reviews the pending suggestions for the current
specification in one confirmation. It applies individual changes before complex
groups, skips conflicts while continuing with independent changes, and resolves
only comments whose proposed changes applied. Linked GitHub resolutions are
included in the confirmation; reply-only comments remain open. No source is
published and no replies are posted.

An agent can use `change_review_context` to get the current fingerprint and
authored paths, then `stage_change` with that fingerprint, an explanation, and
exact, uniquely matching `before` text with its `after` replacement. Stage each
independent edit separately, and submit dependent edits together in one call.
The agent stages suggestions only; it cannot approve or publish them through the canvas.

## Turn a comment thread into a rule

Check **Make this a rule** on an open thread, then address it in a batch. A
GitHub reviewer can do the same by putting `!rule` on its own line in an inline
comment or reply. Add `!rule: explanation` to clarify the request. Quoted and
fenced examples aren't commands.

The batch proposes a numbered rule under a topic in the specification
repository's root `rules.md`. Each rule states the issue, what to change, and
before and after examples. The batch also reviews the entire current
specification and proposes any matching changes in its authored Markdown.
Review the rule and its document changes together on the originating comment.
When rules in the same batch share an identical source edit, the canvas applies
that edit once. A later rule can still apply its other changes if they do not
conflict.
In a linked review, **Apply and reply with rules** saves both locally and sends the saved rule to
its original thread, with one approval. It does not publish source changes
or resolve the thread. If the thread isn't on GitHub yet, its reply stays local.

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
- The adapter targets GitHub.com and your current `gh` account. To link a PR,
  the checkout's origin must match its head repository and local `HEAD` must
  match the live PR head. If the local branch has a different name, use the
  full PR URL. That checkout can read the discussion even after the PR head
  moves, but inline comments appear in **All threads** without a document
  anchor until the checkout matches. Local drafts can still be addressed in
  their own batch. Use the PR branch to post, resolve threads, or publish edits.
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
writes. Nothing is sent to Copilot or GitHub merely by selecting and saving a comment.

## Development

Run `node --test workspace.test.mjs browser.test.mjs` with Node 22 or later. The
browser regression uses Microsoft Edge on Windows by default; set
`REVIEW_TEST_BROWSER` to another Chromium executable if needed. Tests use synthetic
specification data and mock GitHub. `node demo.mjs` starts an interactive synthetic
preview on loopback; stop it with Ctrl+C. The demo does not connect to GitHub or
Copilot or read the installed extension's state.

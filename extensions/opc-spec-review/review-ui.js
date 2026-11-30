const plain = text => String(text ?? "").replace(/\s+/g, " ").trim();
const rev = pr => `${pr.head}:${pr.baseHead}`;
const BLOCK = "h1,h2,h3,h4,h5,h6,p,li,pre,td,th,figure,table,section,article";
const localKey = item => `local:${item.id}`;
const githubKey = item => `github:${item.id}`;

function nodePath(node, text = false) {
    const path = [];
    for (let parent; (parent = node?.parentNode) && node.nodeName !== "BODY"; node = parent) {
        path.unshift([...(text ? parent.childNodes : parent.children)].indexOf(node));
    }
    return path.join(".");
}
const byPath = (root, path, text = false) => path?.split(".").reduce((parent, index) => parent?.[text ? "childNodes" : "children"][Number(index)], root);

function anchoredRange(doc, anchor) {
    if (!anchor.startPoint || !anchor.endPoint || !anchor.quote) return null;
    const start = byPath(doc.body, anchor.startPoint.path, true), end = byPath(doc.body, anchor.endPoint.path, true);
    if (!start || !end || anchor.startPoint.offset > (start.length ?? start.childNodes.length) ||
        anchor.endPoint.offset > (end.length ?? end.childNodes.length)) return null;
    const range = doc.createRange();
    range.setStart(start, anchor.startPoint.offset); range.setEnd(end, anchor.endPoint.offset);
    return plain(range.toString()) === anchor.quote ? range : null;
}

function rangeFor(node, quote) {
    if (!node || !quote) return null;
    const doc = node.ownerDocument, walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const positions = [];
    let text = "", skipped;
    for (let part; (part = walker.nextNode());) {
        if (part.parentElement.closest(".src,nav,script,style")) continue;
        for (let i = 0; i < part.length; i++) {
            if (/\s/.test(part.data[i])) { skipped ??= [part, i]; continue; }
            if (skipped && text) { text += " "; positions.push(skipped); }
            skipped = null;
            text += part.data[i]; positions.push([part, i]);
        }
    }
    const start = text.indexOf(quote);
    if (start < 0 || start !== text.lastIndexOf(quote)) return null;
    const range = doc.createRange();
    const from = positions[start], to = positions[start + quote.length - 1];
    range.setStart(from[0], from[1]);
    range.setEnd(to[0], to[1] + 1);
    return range;
}

export function reviewUI({ $, api, run, element, button, link, confirmAction, notice, frame, getPreview, getSpec, tab, diff, rebuild }) {
    let snapshot, signature = "", conversationSignature = "", active, selection, editingAnchor, composerAnchor, listMode = false, focusOrigin;
    let mountedDoc, resizeObserver, contextSelection, marks = [], request = 0, remoteRequest = 0;
    const checked = new Set(), chosenEdits = new Map(), replyInputs = new Map();
    const args = input => ({ spec: getSpec(), ...input });
    const call = (action, input) => api(action, args(input));

    function owner(node) {
        for (let current = node?.nodeType === 1 ? node : node?.parentElement; current; current = current.parentElement) {
            if (current.id && Object.hasOwn(getPreview()?.map ?? {}, current.id)) return current;
        }
    }
    function noteSelection() {
        const doc = frame.contentDocument, preview = getPreview();
        if (!doc?.body || !preview) return;
        const current = frame.contentWindow.getSelection();
        const focused = doc.activeElement;
        const start = current?.isCollapsed === false ? current.anchorNode :
            (focused !== doc.body ? focused : current?.anchorNode);
        const node = start?.nodeType === 1 ? start : start?.parentElement;
        if (!node || node.closest("nav,header") || node === doc.body || node === doc.documentElement) return;
        const mapped = owner(start);
        const block = node.closest(BLOCK) ?? mapped ?? node;
        const quote = current?.isCollapsed === false ? plain(current.toString()) : "";
        const range = quote && current.rangeCount ? current.getRangeAt(0) : null;
        selection = { element: mapped?.id ?? "", quote, locator: nodePath(block), context: plain(block.textContent).slice(0, 500),
            across: current?.isCollapsed === false && owner(current.anchorNode) !== owner(current.focusNode),
            ...(range ? {
                startPoint: { path: nodePath(range.startContainer, true), offset: range.startOffset },
                endPoint: { path: nodePath(range.endContainer, true), offset: range.endOffset },
            } : {}),
            fingerprint: preview.fingerprint };
        focusOrigin = node;
        $("edit-selection").disabled = !mapped || selection.across;
        $("new-comment").disabled = $("selection-comment").disabled = false;
        return selection;
    }
    function startComposer(anchor) {
        if (!anchor || anchor.fingerprint !== getPreview()?.fingerprint)
            throw new Error("Select text or focus a section in the rendered document first.");
        if (!$("comment-composer").hidden) { $("comment-body").focus(); return; }
        composerAnchor = anchor;
        $("comment-quote").textContent = composerAnchor.quote || composerAnchor.context;
        $("comment-quote").hidden = !$("comment-quote").textContent;
        $("comment-composer").hidden = false;
        $("comment-body").focus();
    }
    function focusDocument(node) {
        if (node?.isConnected) {
            if (!node.hasAttribute("tabindex")) node.tabIndex = -1;
            node.focus({ preventScroll: true });
        } else $("new-comment").focus();
    }
    function closeComposer() {
        $("comment-composer").hidden = true; $("comment-body").value = "";
        composerAnchor = null;
        focusDocument(focusOrigin);
    }
    function closeSelectionMenu(restoreFocus = false) {
        if (!contextSelection) return;
        const { origin } = contextSelection;
        contextSelection = null;
        $("selection-menu").hidden = true;
        if (restoreFocus) focusDocument(origin);
    }
    function openSelectionMenu(event) {
        closeSelectionMenu();
        const doc = frame.contentDocument, current = frame.contentWindow.getSelection();
        if (!current || current.isCollapsed || !current.rangeCount || event.target.closest("a.src,nav,header")) return;
        const rectangles = [...current.getRangeAt(0).getClientRects()];
        const clicked = rectangles.find(rect => event.clientX >= rect.left - 1 && event.clientX <= rect.right + 1 &&
            event.clientY >= rect.top - 1 && event.clientY <= rect.bottom + 1);
        const anchor = (event.button !== 2 || clicked) && noteSelection();
        if (!anchor?.quote) return;
        event.preventDefault();
        contextSelection = { anchor, origin: focusOrigin ?? doc.activeElement };
        const menu = $("selection-menu");
        const viewport = frame.getBoundingClientRect();
        const x = viewport.left + frame.clientLeft + (clicked ? event.clientX : rectangles[0]?.left ?? event.clientX);
        const y = viewport.top + frame.clientTop + (clicked ? event.clientY : rectangles[0]?.bottom ?? event.clientY);
        menu.hidden = false;
        menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
        menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;
        $("context-comment").focus({ preventScroll: true });
    }
    function prPanel(open) {
        $("pr-panel").hidden = !open; $("pr-tools").setAttribute("aria-expanded", String(open));
        if (open) (snapshot?.pr ? $("close-pr") : $("pr-target")).focus();
        else $("pr-tools").focus();
    }
    function prInfo() {
        const pr = snapshot?.pr;
        $("pr-unlinked").hidden = !!pr; $("pr-linked").hidden = !pr;
        $("comments-github").textContent = pr ? `PR #${pr.number}` : "Link a PR";
        const info = $("pr-info");
        info.replaceChildren();
        if (pr) info.append(link(`#${pr.number} ${pr.title}`, pr.url), element("p",
            snapshot.stale ? `GitHub refresh failed: ${snapshot.stale}. Showing last known state.` :
                pr.state === "closed" ? "This PR is closed; its threads are read-only." : `Linked to ${pr.repo} · ${pr.head.slice(0, 12)}`, "hint"));
        else info.textContent = "Link an open PR to share a review or address comments with Copilot.";
    }

    function locate(anchor, thread) {
        const preview = getPreview(), doc = frame.contentDocument;
        if (!preview || !doc?.body) return null;
        if (anchor) {
            if (anchor.fingerprint === preview.fingerprint) {
                const node = byPath(doc.body, anchor.locator) ?? doc.getElementById(anchor.element);
                if (!node) return null;
                const owner = doc.getElementById(anchor.element);
                const range = anchoredRange(doc, anchor) ?? rangeFor(node, anchor.quote);
                return range ? { node, range } : { node: owner ?? node, range: rangeFor(owner, anchor.quote) };
            }
            if (!anchor.file || !anchor.quote || !anchor.context) return null;
            const matching = Object.entries(preview.map).filter(([, value]) => value.file === anchor.file)
                .map(([id]) => frame.contentDocument.getElementById(id)).filter(Boolean)
                .flatMap(root => [root, ...root.querySelectorAll(BLOCK)])
                .filter(node => plain(node.textContent) === anchor.context)
                .filter((node, i, all) => all.indexOf(node) === i)
                .map(node => ({ node, range: rangeFor(node, anchor.quote) })).filter(value => value.range);
            return matching.length === 1 ? matching[0] : null;
        }
        if (snapshot?.stale || !thread?.pinHash || preview.files[thread.path] !== thread.pinHash || thread.outdated || thread.side !== "RIGHT") return null;
        const matches = Object.entries(preview.map).filter(([, value]) => thread.path === value.file &&
            value.line <= (thread.startLine ?? thread.line) && (value.endLine ?? value.line) >= thread.line);
        const span = ([, value]) => (value.endLine ?? value.line) - value.line;
        matches.sort((a, b) => span(a) - span(b));
        if (!matches.length || matches.length > 1 && span(matches[0]) === span(matches[1])) return null;
        const node = doc.getElementById(matches[0][0]);
        return node && { node };
    }

    function paintMargin() {
        const limit = frame.clientHeight - 23;
        const visible = [];
        for (const { marker, anchor } of marks) {
            const box = anchor.range?.getBoundingClientRect() ?? anchor.node.getBoundingClientRect();
            const top = Math.max(0, box.top);
            marker.classList.add("off-page");
            if (box.bottom >= 0 && top <= limit) visible.push({ top, marker });
        }
        visible.sort((a, b) => a.top - b.top);
        const capacity = Math.floor(limit / 24) + 1;
        let last = -24;
        for (const [index, { marker, top }] of visible.slice(0, capacity).entries()) {
            last = Math.max(last + 24, Math.min(top, limit - (Math.min(visible.length, capacity) - index - 1) * 24));
            marker.classList.remove("off-page"); marker.style.top = `${last}px`;
        }
    }
    function paint(threads) {
        const doc = frame.contentDocument, win = frame.contentWindow;
        if (!doc?.body) return;
        doc.querySelectorAll("[data-review-current]").forEach(node => node.removeAttribute("data-review-current"));
        const ranges = [], selected = [];
        const margin = $("comment-margin");
        margin.replaceChildren(); marks = [];
        for (const thread of threads) {
            if (!thread.placement || thread.resolved && thread.key !== active) continue;
            const { node, range } = thread.placement;
            if (range) (thread.key === active ? selected : ranges).push(range);
            else if (thread.key === active) node.setAttribute("data-review-current", "");
            if (thread.resolved) continue;
            const marker = button(thread.key === active ? "◆" : "●", () => jump(thread.key, true));
            marker.className = "margin-mark";
            marker.setAttribute("aria-label", `Comment by ${thread.author ?? "you"}: ${thread.body.slice(0, 100)}`);
            if (thread.key === active) marker.setAttribute("aria-current", "true");
            margin.append(marker); marks.push({ marker, anchor: thread.placement });
        }
        if (win.CSS?.highlights) {
            win.CSS.highlights.set("review-comments", new win.Highlight(...ranges));
            win.CSS.highlights.set("review-selection", new win.Highlight(...selected));
        }
        paintMargin();
    }

    function allThreads() {
        const associated = new Map(snapshot.drafts.filter(item => item.remote?.thread).map(item => [item.remote.thread, item]));
        return [
            ...snapshot.drafts.filter(item => item.state !== "posted").map(item => ({
                ...item, key: localKey(item), author: "You", local: true, placement: locate(item.anchor), root: item.id,
            })),
            ...snapshot.threads.map(item => {
                const related = associated.get(item.id);
                const pin = locate(null, item);
                return { ...item, key: githubKey(item), placement: pin ? locate(related?.anchor, item) ?? pin : null,
                    replies: [...(related?.replies ?? []), ...item.replies],
                    anchor: related?.anchor,
                    originalAnchor: related?.originalAnchor,
                };
            }),
        ];
    }
    function jump(key, toCard) {
        const threads = allThreads();
        const thread = threads.find(item => item.key === key);
        if (!thread) return;
        active = key;
        const { node, range } = thread.placement ?? {};
        if (node) {
            const start = range?.startContainer;
            const target = start?.nodeType === Node.ELEMENT_NODE ? start : start?.parentElement ?? node;
            target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
            const box = range?.getClientRects()[0];
            if (box) frame.contentWindow.scrollBy({ top: box.top + box.height / 2 - frame.clientHeight / 2, behavior: "instant" });
        }
        for (const card of $("comments").querySelectorAll(".thread")) {
            const current = card.id === `thread-${key}`;
            card.classList.toggle("current", current);
            const show = card.querySelector(".thread-jump");
            if (current) show?.setAttribute("aria-current", "true");
            else show?.removeAttribute("aria-current");
        }
        paint(threads);
        if (toCard) {
            if (!document.getElementById(`thread-${key}`)) {
                setMode(true);
                $("thread-filter").value = "all";
                render(true);
            }
            const card = document.getElementById(`thread-${key}`);
            card?.focus({ preventScroll: true });
            card?.scrollIntoView({ block: "nearest" });
        }
    }
    function setMode(value) {
        listMode = value;
        $("context-view").setAttribute("aria-pressed", String(!value));
        $("list-view").setAttribute("aria-pressed", String(value));
        $("thread-filter").hidden = !value;
    }

    function labeledCheck(label, checked, onChange, labelClass = "") {
        const wrapper = element("label", undefined, `choice ${labelClass}`);
        const check = element("input"); check.type = "checkbox"; check.checked = checked;
        check.addEventListener("change", () => onChange(check.checked));
        wrapper.append(check, document.createTextNode(label));
        return wrapper;
    }
    function status(thread) {
        if (!thread.local) return thread.outdated ? "Posted · outdated" : "Posted on PR";
        if (thread.note) return "PR conversation note · local anchor";
        if (thread.noteWrite) return "Conversation note outcome unknown · refresh";
        if (thread.state === "submitting") return "Submission pending verification · refresh";
        if (thread.state === "staged") return "Staged locally";
        return "Local draft";
    }
    const editableProposal = item => item.state === "edit" || item.state === "rule";
    function threadCard(thread, open) {
        const card = element("article", undefined, `card thread${active === thread.key ? " current" : ""}`);
        card.id = `thread-${thread.key}`; card.tabIndex = -1;
        const header = element("div", undefined, "inline thread-meta");
        const label = thread.url ? link(thread.author ?? "GitHub", thread.url) : element("strong", thread.author);
        header.append(label, element("span", `${status(thread)}${thread.resolved ? " · resolved" : ""}`, "badge"));
        if (!thread.resolved && thread.state !== "submitting" && open) header.append(labeledCheck("Select", checked.has(thread.key), value => {
            if (value) checked.add(thread.key); else checked.delete(thread.key);
            $("address-selected").disabled = !checked.size;
        }));
        card.append(header);
        const rule = thread.ruleStatus;
        if (rule?.id || rule?.pending) card.append(element("p", rule.id ? `${rule.id}${rule.pending ? " · revision requested" : " · repository rule"}` : "New repository rule requested", "hint"));
        if (rule?.error) card.append(element("p", rule.error, "hint"));
        if (rule && !thread.resolved && thread.state !== "submitting" && (thread.local || open)) {
            const mark = labeledCheck(rule.id ? `Revise ${rule.id}` : "Make this a rule", rule.pending, run(async value => {
                try { await call("thread-rule", { key: thread.key, marked: value }); }
                finally {
                    await update(true);
                    document.getElementById(card.id)?.querySelector(".rule-mark input")?.focus({ preventScroll: true });
                }
            }), "rule-mark");
            if (rule.directive) {
                mark.querySelector("input").disabled = true;
                mark.title = "An external !rule directive already requested this action.";
            }
            card.append(mark);
        }
        if (thread.anchor?.quote) card.append(element("blockquote", thread.anchor.quote));
        const original = thread.originalAnchor;
        if (original && original !== thread.anchor && (original.file !== thread.anchor?.file || original.line !== thread.anchor?.line || original.head !== thread.anchor?.head))
            card.append(element("p", `Originally: ${original.file ?? "rendered text"}${original.line ? `:${original.line}` : ""} · ${original.head.slice(0, 12)}`, "meta"));
        card.append(element("p", thread.body, "body"));
        for (const reply of thread.replies) {
            const row = element("div", undefined, "reply");
            row.append(reply.url ? link(reply.author ?? "GitHub", reply.url) : element("p", reply.author, "meta"), element("p", reply.body, "body"));
            card.append(row);
        }
        if (thread.placement) {
            card.classList.add("thread-anchored");
            const show = button("Show in document", () => jump(thread.key, false));
            show.className = "thread-jump";
            if (active === thread.key) show.setAttribute("aria-current", "true");
            card.append(show);
            card.addEventListener("click", event => {
                if (event.target.closest("button,a,input,label,textarea,select,summary")) return;
                const text = window.getSelection();
                if (text?.isCollapsed === false && card.contains(text.anchorNode)) return;
                jump(thread.key, false);
            });
        } else card.append(element("p", `Not pinned${thread.path ? ` · ${thread.path}:${thread.originalLine ?? thread.line ?? "file"}` : " · select a current passage to re-anchor"}`, "hint"));
        if (thread.note?.url) card.append(link("Open conversation note", thread.note.url));
        const more = element("details", undefined, "thread-tools");
        more.append(element("summary", "Thread actions"));
        const controls = element("div", undefined, "inline");
        more.append(controls); card.append(more);
        if (thread.local && ["draft", "staged"].includes(thread.state) && !thread.noteWrite) {
            if (!thread.resolved) controls.append(button(thread.state === "draft" ? "Stage draft" : "Unstage", async () => {
                await call("thread-update", { action: thread.state === "draft" ? "stage" : "unstage", id: thread.root });
                await update();
            }));
            controls.append(button("Re-anchor", () => {
                editingAnchor = thread.root;
                $("selection-comment").textContent = "Use selection as anchor";
                notice("Select current text in the document, then choose Use selection as anchor.");
                frame.focus();
            }));
            const edit = element("textarea"); edit.setAttribute("aria-label", "Edit comment text"); edit.hidden = true; edit.value = thread.body;
            const save = button("Save comment", async () => {
                await call("thread-update", { action: "edit", id: thread.root, body: edit.value }); await update();
            });
            save.hidden = true;
            controls.append(button("Edit comment", () => { edit.hidden = save.hidden = false; edit.focus(); }), button("Discard", async () => {
                if (!await confirmAction("Discard local comment?", "This removes the draft and its local replies.")) return;
                await call("thread-update", { action: "discard", id: thread.root }); await update();
            }));
            card.append(edit, save);
            if (open && thread.state === "staged") controls.append(button("Post this inline comment...", () => submit(thread.root)));
            if (open) controls.append(button("Post as PR conversation note...", async () => {
                const preview = await call("note-preview", { id: thread.root });
                if (!await confirmAction("Post a conversation note?", `Post as ${preview.viewer} on PR #${preview.pr.number}. This is not inline.\n\n${preview.body}`)) return;
                await call("note-post", { id: thread.root, viewer: preview.viewer, revision: rev(preview.pr), body: preview.body, confirm: true });
                await loadRemote();
            }));
        }
        if (thread.state !== "submitting" && (thread.local || open && (thread.resolved ? thread.canUnresolve : thread.canResolve))) {
            controls.append(button(thread.resolved ? "Reopen" : "Resolve", async () => {
                if (!thread.local && !await confirmAction("Update this PR thread?", `${thread.resolved ? "Reopen" : "Resolve"} the thread on PR #${snapshot.pr.number}.`)) return;
                await call("thread-resolve", { key: thread.key, resolved: !thread.resolved, confirm: !thread.local, revision: snapshot.pr && rev(snapshot.pr) });
                if (thread.local) await update(); else await loadRemote();
            }));
        }
        if (!thread.resolved && (thread.local || open && thread.rootId) && !snapshot.threadWrites[thread.id]) {
            const reply = element("textarea"); reply.rows = 2; reply.setAttribute("aria-label", `Reply to ${thread.author}`);
            reply.value = replyInputs.get(thread.key) ?? "";
            reply.hidden = !replyInputs.has(thread.key);
            reply.addEventListener("input", () => replyInputs.set(thread.key, reply.value));
            const send = button(thread.local ? "Save local reply" : "Post reply...", async () => {
                const pr = snapshot.pr, viewer = thread.local ? null : await call("review-viewer");
                if (!thread.local && !await confirmAction("Post this reply?", `Reply as ${viewer} on PR #${pr.number}.`)) return;
                await call("thread-reply", { key: thread.key, body: reply.value, viewer, confirm: !thread.local, revision: pr && rev(pr) });
                replyInputs.delete(thread.key);
                if (thread.local) await update(); else await loadRemote();
            });
            send.hidden = reply.hidden;
            card.append(button("Reply", () => { reply.hidden = send.hidden = false; replyInputs.set(thread.key, reply.value); reply.focus(); }), reply, send);
        } else if (snapshot.threadWrites[thread.id]) card.append(element("p", "Prior reply is not verified. Refresh GitHub before posting another reply.", "hint"));
        return card;
    }

    function render(force = false) {
        if (!snapshot) return;
        const threads = allThreads();
        const open = snapshot.pr?.state === "open" && !snapshot.stale && !snapshot.needsRefresh;
        const present = new Set(threads.filter(item => !item.resolved && item.state !== "submitting").map(item => item.key));
        for (const key of checked) if (!present.has(key)) checked.delete(key);
        $("comment-count").textContent = String(threads.filter(item => !item.resolved).length);
        $("comment-count").hidden = !threads.length;
        $("stage-review").hidden = !snapshot.drafts.some(item => item.state === "draft" && !item.resolved && !item.noteWrite);
        $("submit-review").hidden = !open || !snapshot.drafts.some(item => item.state === "staged" && !item.noteWrite && !item.resolved);
        $("address-all").hidden = $("address-selected").hidden = !open || !present.size;
        $("address-selected").disabled = !checked.size;
        const filter = $("thread-filter").value;
        const visible = listMode ? threads.filter(item => filter === "all" || filter === "resolved" && item.resolved ||
            filter === "open" && !item.resolved || filter === "local" && item.local) : threads.filter(item => item.placement && !item.resolved);
        const container = $("comments");
        const focus = document.activeElement;
        if (!force && container.contains(focus) && (focus.matches("textarea,input") || focus.closest("details[open]"))) return false;
        container.replaceChildren(...visible.map(item => threadCard(item, open)));
        if (!visible.length) container.append(element("p", threads.length ? "No threads in this view. Try All threads or change the filter." : "Select text and choose New comment.", "empty"));
        paint(threads);
        return true;
    }

    function renderBatches() {
        const data = JSON.stringify(snapshot.batches);
        if (data === conversationSignature) return;
        conversationSignature = data;
        const container = $("batches");
        container.replaceChildren(...snapshot.batches.toReversed().map(job => {
            const card = element("article", undefined, "card batch");
            card.append(element("h3", `Address comments · ${job.state}`), element("p", `${job.items.filter(item => item.state !== "queued").length} of ${job.items.length} outcomes`, "meta"));
            if (job.error) card.append(element("p", job.error, "hint"));
            const selected = chosenEdits.get(job.id) ?? new Set(job.items.filter(editableProposal).map(item => item.id));
            const retry = [];
            for (const item of job.items) {
                const row = element("section", undefined, "batch-item");
                row.append(element("h4", item.title), element("p", item.body ?? item.state, "body"));
                if (item.state === "edit" && item.source) {
                    if (job.state === "complete") row.append(labeledCheck("Include this edit", selected.has(item.id), value => {
                        if (value) selected.add(item.id); else selected.delete(item.id);
                        chosenEdits.set(job.id, selected);
                    }));
                    const details = element("details"); details.open = true; details.append(element("summary", item.source.file), diff(item.source.original, item.replacement));
                    row.append(details);
                    if (job.state === "applied") row.append(element("p", item.applied ? "Applied locally" : "Not applied", "meta"));
                }
                if (item.ruleRequest) {
                    const { id, previous } = item.ruleRequest;
                    row.append(element("p", `${previous ? "Revise" : "Create"} ${id}`, "meta"));
                    if (item.proposedRule) {
                        if (job.state === "complete") row.append(labeledCheck("Include rule and all its document edits", selected.has(item.id), value => {
                            if (value) selected.add(item.id); else selected.delete(item.id);
                            chosenEdits.set(job.id, selected);
                        }));
                        const rule = element("details"); rule.open = true;
                        rule.append(element("summary", `rules.md · ${item.rule.group}`),
                            previous ? diff(previous, item.proposedRule) : element("pre", item.proposedRule));
                        row.append(rule);
                        for (const edit of item.edits) {
                            const source = element("details");
                            source.append(element("summary", edit.file), diff(edit.original, edit.replacement));
                            row.append(source);
                        }
                        if (!item.edits.length) row.append(element("p", "No document changes proposed for this rule.", "hint"));
                        if (job.state === "applied") row.append(element("p", item.appliedRule ? "Rule saved locally" : "Rule not applied", "meta"));
                    }
                }
                if (item.localReply || item.publishedReply) row.append(element("p", item.publishedReply ? "Reply posted on PR" : "Reply saved locally", "meta"));
                if (item.publishedReply?.url) row.append(link("View reply", item.publishedReply.url));
                if (item.replyError || item.replyWrite && !item.publishedReply) row.append(element("p", item.replyError ?? "Reply outcome unknown; refresh GitHub.", "hint"));
                if (item.state === "blocked" || item.state === "queued" && ["failed", "cancelled"].includes(job.state)) retry.push(item.key);
                card.append(row);
            }
            if (["queued", "running"].includes(job.state)) card.append(button("Cancel batch", async () => { await call("batch-cancel", { id: job.id }); await update(); }));
            if (job.state === "complete" && job.items.some(editableProposal)) {
                const hasRules = job.items.some(item => item.state === "rule");
                const apply = async sendRules => {
                    if (!selected.size) throw new Error("Select one or more compatible proposals.");
                    const items = [...selected];
                    const rules = job.items.filter(item => item.state === "rule" && items.includes(item.id));
                    if (sendRules && !rules.length) throw new Error("Select at least one rule to apply and reply with.");
                    const pr = snapshot.pr, viewer = sendRules ? await call("review-viewer") : null;
                    if (sendRules && (!viewer || pr?.state !== "open")) throw new Error("Refresh the linked PR before posting replies.");
                    if (!await confirmAction(sendRules ? "Apply and reply with these rules?" : "Apply selected proposals locally?",
                        `Apply ${items.length} reviewed proposals${rules.length ? ", including rules.md and the selected rules' document edits" : ""}. ` +
                        (sendRules ? `Reply with the exact saved rules on PR #${pr.number} as ${viewer}. Replies without a GitHub thread stay local. No source changes are pushed.` :
                            "Nothing is published or posted."))) return;
                    await call("batch-apply", { id: job.id, items, confirm: true });
                    await update(); await rebuild();
                    if (!sendRules) return;
                    const ready = await call("batch-ready", { id: job.id });
                    if (ready.viewer !== viewer || rev(ready.pr) !== rev(pr)) throw new Error("Changes saved locally, but the PR or account changed. Review prepared replies before posting.");
                    const entries = ready.entries.filter(item => item.rule && !item.reason && rules.some(rule => rule.id === item.id));
                    if (entries.length !== rules.length) throw new Error("Changes saved locally. Some rule replies aren't ready; check Activity.");
                    const result = await call("batch-reply", { id: job.id, entries, revision: rev(pr), viewer, confirm: true });
                    await loadRemote();
                    replyResult(result);
                };
                if (hasRules) card.append(button("Apply and reply with rules...", () => apply(true)));
                card.append(button(hasRules ? "Apply selected proposals locally..." : "Apply selected edits locally...", () => apply(false)));
            }
            if (retry.length && !["queued", "running"].includes(job.state)) card.append(button("Retry unfinished items...", () => address(false, retry)));
            if (["complete", "applied", "cancelled"].includes(job.state)) card.append(button("Review prepared replies...", () => replyDialog(job.id)));
            return card;
        }));
    }

    function replyResult(result) {
        notice(`${result.filter(item => item.state === "posted").length} posted · ${result.filter(item => item.state === "local").length} saved locally · ${result.filter(item => item.state === "failed").length} need attention`);
    }

    async function replyDialog(id) {
        const ready = await call("batch-ready", { id });
        if (!ready.entries.length) { notice("No replies are ready. Refresh GitHub or publish accepted fixes first."); return; }
        const section = element("div", undefined, "reply-review card");
        document.querySelector(".reply-review")?.remove();
        section.append(element("h3", `Review replies · PR #${ready.pr.number}`), element("p", `GitHub replies will be sent as ${ready.viewer}. Replies without a GitHub thread stay local.`, "hint"));
        const drafts = [];
        for (const item of ready.entries) {
            if (item.reason) { section.append(element("p", item.reason, "hint")); continue; }
            const row = element("div"), check = element("input"), text = element("textarea");
            check.type = "checkbox"; check.checked = true;
            const label = element("label", undefined, "choice"); label.append(check, document.createTextNode(item.thread ? "Post this reply to its original PR thread" : "Save this reply only in the local thread"));
            text.value = item.body; text.rows = 3; text.setAttribute("aria-label", "Prepared reply");
            text.readOnly = item.rule;
            row.append(label, text); section.append(row); drafts.push({ id: item.id, check, text });
        }
        section.append(button("Approve selected replies", async () => {
            const entries = drafts.filter(item => item.check.checked).map(item => ({ id: item.id, body: item.text.value }));
            if (!entries.length) throw new Error("Choose replies to approve.");
            const result = await call("batch-reply", { id, entries, revision: rev(ready.pr), viewer: ready.viewer, confirm: true });
            section.remove(); await loadRemote();
            replyResult(result);
        }), button("Cancel", () => section.remove()));
        $("batches").after(section);
        section.querySelector("textarea,button")?.focus();
    }

    async function update(force = false) {
        if (!getSpec()) return;
        const id = ++request, spec = getSpec(), next = await call("review");
        if (id !== request || spec !== getSpec()) return;
        const nextSignature = JSON.stringify(next);
        snapshot = next;
        if (!force && nextSignature === signature) return;
        $("rule-guidance").hidden = !snapshot.guidance && !snapshot.ruleError;
        $("rule-guidance-text").textContent = snapshot.ruleError ?? snapshot.guidance ?? "";
        prInfo(); renderBatches(); if (render(force)) signature = nextSignature;
        const conversation = [...snapshot.conversation, ...snapshot.reviews];
        $("github-conversation").hidden = !conversation.length;
        $("conversation").replaceChildren(...conversation.map(item => {
            const card = element("article", undefined, "card");
            card.append(link(`${item.author ?? "GitHub"}${item.state ? ` · ${item.state}` : " · conversation"}`, item.url), element("p", item.body, "body"));
            return card;
        }));
    }
    async function loadRemote() {
        const id = ++remoteRequest, spec = getSpec(), value = await call("review-refresh");
        if (id !== remoteRequest || spec !== getSpec()) return;
        await update();
        if (value.stale) notice(`GitHub refresh failed: ${value.stale}. Local drafts are unchanged.`, true);
    }
    async function address(all, keys = [...checked]) {
        const pr = snapshot?.pr;
        if (!pr) throw new Error("Link an open PR before starting a review batch.");
        const count = all ? allThreads().filter(item => !item.resolved && item.state !== "submitting").length : keys.length;
        if (!await confirmAction(all ? "Address all open comments?" : "Address selected comments?",
            `Ask Copilot once to address ${all ? "eligible threads for this specification (up to " + count + ")" : count + " selected threads"}. Marked rules include a document-wide review. Results are proposals only. Resolved threads and general PR conversation are excluded.`)) return;
        await call("batch-start", { all, keys, revision: rev(pr) });
        checked.clear(); await update(true); tab("drafts");
        notice("Review batch queued. Keep reading or adding comments while Copilot works.");
    }
    async function startOrReanchor() {
        noteSelection();
        if (!editingAnchor) { startComposer(selection); return; }
        if (!selection) throw new Error("Select a current passage to re-anchor.");
        await call("thread-update", { ...selection, id: editingAnchor, action: "reanchor" });
        editingAnchor = null; $("selection-comment").textContent = "Comment on selection"; await update(true);
    }
    function shortcut(event) {
        if (event.ctrlKey && event.altKey && event.key.toLowerCase() === "m") {
            event.preventDefault(); run(startOrReanchor)(event);
        }
    }
    document.addEventListener("keydown", shortcut);
    document.addEventListener("pointerdown", event => {
        if (!$("selection-menu").contains(event.target)) closeSelectionMenu();
    });
    document.addEventListener("scroll", () => closeSelectionMenu(), { passive: true });
    $("selection-menu").addEventListener("keydown", event => {
        if (event.key === "Escape" || event.key === "Tab") {
            event.preventDefault();
            closeSelectionMenu(true);
        }
    });
    $("context-comment").addEventListener("click", run(() => {
        const selected = contextSelection;
        closeSelectionMenu();
        if (selected) {
            if ($("comment-composer").hidden) focusOrigin = selected.origin;
            startComposer(selected.anchor);
        }
    }));
    $("selection-comment").addEventListener("click", run(startOrReanchor));
    $("new-comment").addEventListener("click", run(startOrReanchor));
    $("cancel-comment").addEventListener("click", closeComposer);
    $("comment-body").addEventListener("keydown", event => {
        if (event.key === "Escape") { event.preventDefault(); closeComposer(); }
        else if (event.ctrlKey && event.key === "Enter") { event.preventDefault(); $("save-comment").click(); }
    });
    $("save-comment").addEventListener("click", run(async () => {
        if ($("save-comment").disabled) return;
        $("save-comment").disabled = true;
        try {
            const result = await call("thread-create", { ...composerAnchor, body: $("comment-body").value });
            closeComposer(); active = `local:${result.id}`; await update(true);
            if (result.suggest) {
                $("pr-panel").hidden = false;
                $("pr-tools").setAttribute("aria-expanded", "true");
            }
            notice("Comment saved locally.");
        } finally { $("save-comment").disabled = false; }
    }));
    $("context-view").addEventListener("click", () => { setMode(false); render(true); });
    $("list-view").addEventListener("click", () => { setMode(true); render(true); });
    $("thread-filter").addEventListener("change", () => render(true));
    $("pr-tools").addEventListener("click", () => prPanel($("pr-panel").hidden));
    $("comments-github").addEventListener("click", () => prPanel(true));
    $("keep-drafting").addEventListener("click", () => prPanel(false));
    $("close-pr").addEventListener("click", () => prPanel(false));
    $("refresh-comments").addEventListener("click", run(loadRemote));
    $("link-pr").addEventListener("click", run(async () => {
        let target = $("pr-target").value.trim();
        if (!target) {
            const { pr } = await call("review-discover");
            if (!pr) { $("pr-info").textContent = "No matching open PR was found. Your drafts are still local."; return; }
            target = pr.url;
        }
        if (!await confirmAction("Link this pull request?", `${target}\nNothing will be posted.`)) return;
        await call("review-link", { target });
        await loadRemote(); notice("Pull request linked. Drafts are still local.");
    }));
    $("open-pr").addEventListener("click", run(async () => {
        const plan = await call("review-open");
        $("pr-create").hidden = false; $("pr-base").value = plan.base; $("pr-base").focus();
    }));
    $("prepare-pr").addEventListener("click", run(async () => {
        const plan = await call("review-open", { base: $("pr-base").value.trim() });
        if (!plan.head) throw new Error("Choose a base branch.");
        if (!await confirmAction("Open a draft pull request?", `${plan.repo}: ${plan.branch} -> ${plan.base}\n${plan.remoteHead === plan.head ? "No push needed." : `Authorize pushing only the confirmed topic SHA ${plan.head} to origin.`}\n\n${plan.commits}\nUncommitted files will not be published.`)) return;
        await call("operation", { ...plan, kind: "open-review", confirm: true }); tab("drafts");
        notice("Draft PR request queued. Your drafts remain local; link the resulting PR once it is ready.");
    }));
    $("stage-review").addEventListener("click", run(async () => { await call("stage-all"); await update(true); notice("Comments staged locally."); }));
    async function submit(single) {
        const plan = await call("review-submission");
        const entries = single ? plan.entries.filter(item => item.id === single) : plan.entries;
        const eligible = entries.filter(item => !item.reason);
        const included = eligible.map(item => `${item.path}:${item.line} · ${item.body.slice(0, 90)}`).join("\n");
        const excluded = entries.filter(item => item.reason).map(item => `${item.body.slice(0, 90)} · ${item.reason}`).join("\n");
        const detail = `PR #${plan.pr.number} · ${plan.viewer}\n\n${eligible.length} eligible\n${included}\n\nExcluded:\n${excluded || "None"}`;
        if ((!single && !plan.enabled) || !eligible.length) {
            notice(`${!single && !plan.enabled ? "Bulk inline submission is disabled on this host. Post eligible comments from their Thread actions. " : ""}${detail}`, true);
            return;
        }
        if (!await confirmAction(single ? "Post this inline PR comment?" : "Submit this GitHub review?", detail)) return;
        await call("review-submit", { single, confirm: true, revision: rev(plan.pr), viewer: plan.viewer, entries: eligible.map(item => [item.id, item.body, item.path, item.line]) });
        await loadRemote();
    }
    $("submit-review").addEventListener("click", run(() => submit()));
    $("address-all").addEventListener("click", run(() => address(true)));
    $("address-selected").addEventListener("click", run(() => address(false)));

    return {
        update, loadRemote, noteSelection,
        hasUnsaved: () => !$("comment-composer").hidden && !!$("comment-body").value,
        clear() {
            closeSelectionMenu();
            selection = null; editingAnchor = null; active = null; snapshot = null; checked.clear(); signature = ""; conversationSignature = "";
            $("comment-composer").hidden = true; $("comment-body").value = ""; composerAnchor = null;
            replyInputs.clear(); chosenEdits.clear(); document.querySelector(".reply-review")?.remove();
            $("selection-comment").textContent = "Comment on selection";
            $("new-comment").disabled = $("selection-comment").disabled = $("edit-selection").disabled = true;
        },
        mount() {
            const doc = frame.contentDocument;
            if (!doc || mountedDoc === doc) return;
            mountedDoc = doc;
            closeSelectionMenu();
            doc.addEventListener("contextmenu", openSelectionMenu);
            doc.addEventListener("pointerdown", () => closeSelectionMenu());
            doc.addEventListener("selectionchange", noteSelection);
            doc.addEventListener("mouseup", noteSelection);
            doc.addEventListener("focusin", noteSelection);
            doc.addEventListener("keydown", shortcut);
            frame.contentWindow.addEventListener("scroll", () => { closeSelectionMenu(); paintMargin(); }, { passive: true });
            resizeObserver?.disconnect();
            resizeObserver = new ResizeObserver(paintMargin);
            resizeObserver.observe(doc.documentElement);
            if (snapshot) render(true);
        },
    };
}

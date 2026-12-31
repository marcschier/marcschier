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

export function rangeFor(node, quote) {
    if (!node || !quote) return null;
    const doc = node.ownerDocument, walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const positions = [];
    let text = "", skipped;
    for (let part; (part = walker.nextNode());) {
        if (part.parentElement.closest(".src,nav,script,style,.tracked-callout,.tracked-mark ins")) continue;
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

export function reviewUI({ $, api, run, element, button, link, confirmAction, notice, frame, getPreview, canEdit, getSpec, tab, requestCard,
    beforeRender, afterRender, onSnapshot, editInPlace, editingInPlace, openSource, reviewChange, syncQueued }) {
    let snapshot, signature = "", conversationSignature = "", active, selection, editingAnchor, composerAnchor, listMode = false, focusOrigin;
    let mountedDoc, resizeObserver, contextSelection, marks = [], request = 0, remoteRequest = 0;
    const checked = new Set(), replyInputs = new Map(), questionInputs = new Map();
    const mounted = new WeakSet();
    const collapsedThreads = new Map();
    let preferencesLoaded = false, revealed;
    const args = input => ({ spec: getSpec(), ...input });
    const call = (action, input) => api(action, args(input));

    function setAnchorTarget(id) {
        editingAnchor = id;
        const command = $("selection-comment");
        command.hidden = !id;
    }
    const prOpen = () => snapshot?.pr?.state === "open" && !snapshot.pr.readOnly && !snapshot.stale && !snapshot.needsRefresh && !snapshot.syncPending;
    const batchEligible = (thread, open) => !thread.resolved && (thread.local
        ? !thread.conversation && !thread.remote && ["draft", "staged"].includes(thread.state)
        : open && !!thread.rootId);

    function owner(node) {
        for (let current = node?.nodeType === 1 ? node : node?.parentElement; current; current = current.parentElement) {
            if (current.id && Object.hasOwn(getPreview()?.map ?? {}, current.id)) return current;
        }
    }
    function noteSelection() {
        const doc = frame.contentDocument, preview = getPreview();
        if (!doc?.body || !preview || editingInPlace()) return;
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
        if (node.closest(".tracked-mark") || range && [...doc.querySelectorAll(".tracked-mark")].some(mark => range.intersectsNode(mark))) {
            selection = null;
            $("selection-comment").disabled = true;
            return null;
        }
        let side, currentContext;
        if (preview.base) {
            const root = range?.commonAncestorContainer ?? node;
            const owner = root.nodeType === Node.ELEMENT_NODE ? root : root.parentElement;
            const fragment = range?.cloneContents();
            const only = tag => fragment?.children.length === 1 && fragment.firstElementChild.matches(tag) &&
                plain(fragment.firstElementChild.textContent) === quote;
            side = owner.closest("del") ? "deleted" : owner.closest("ins") ? "added" :
                only("del") ? "deleted" : only("ins") ? "added" : fragment?.querySelector("del") ? "mixed" : "unchanged";
            const currentBlock = block.cloneNode(true);
            currentBlock.querySelectorAll("del,.src").forEach(node => node.remove());
            currentContext = plain(currentBlock.textContent).slice(0, 4000);
        }
        selection = { page: preview.page, side, currentContext, element: mapped?.id ?? "", quote, locator: nodePath(block), context: plain(block.textContent).slice(0, 500),
            across: current?.isCollapsed === false && owner(current.anchorNode) !== owner(current.focusNode),
            ...(range ? {
                startPoint: { path: nodePath(range.startContainer, true), offset: range.startOffset },
                endPoint: { path: nodePath(range.endContainer, true), offset: range.endOffset },
            } : {}),
            fingerprint: preview.fingerprint };
        focusOrigin = node;
        $("selection-comment").disabled = false;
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
        } else frame.focus();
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
        if (editingInPlace()) return;
        const doc = frame.contentDocument, current = frame.contentWindow.getSelection();
        if (!current || current.isCollapsed || !current.rangeCount || event.target.closest("a.src,nav,header")) return;
        const rectangles = [...current.getRangeAt(0).getClientRects()];
        const clicked = rectangles.find(rect => event.clientX >= rect.left - 1 && event.clientX <= rect.right + 1 &&
            event.clientY >= rect.top - 1 && event.clientY <= rect.bottom + 1);
        const anchor = (event.button !== 2 || clicked) && noteSelection();
        if (!anchor?.quote) return;
        event.preventDefault();
        const range = current.getRangeAt(0);
        const target = range.startContainer;
        const mapped = canEdit() && getPreview()?.map[anchor.element];
        const exact = anchor.element && rangeFor(doc.getElementById(anchor.element), anchor.quote);
        const eligible = !anchor.across && mapped && !mapped.generated && mapped.file.endsWith(".md") &&
            mapped.file !== "source/agreement-of-use.md" && target === range.endContainer &&
            target.nodeType === Node.TEXT_NODE && target.parentElement.matches("p") &&
            !target.parentElement.closest("table,figure,.tracked-callout") &&
            range.toString() === anchor.quote && exact?.startContainer === target &&
            exact.startOffset === range.startOffset && exact.endContainer === target && exact.endOffset === range.endOffset;
        contextSelection = { anchor, origin: focusOrigin ?? doc.activeElement, range: eligible ? range.cloneRange() : null };
        $("context-inline-edit").disabled = !eligible;
        $("edit-selection").disabled = !mapped || mapped.generated || anchor.across;
        $("context-ask").disabled = !mapped || anchor.across;
        const menu = $("selection-menu");
        const viewport = frame.getBoundingClientRect();
        const x = viewport.left + frame.clientLeft + (clicked ? event.clientX : rectangles[0]?.left ?? event.clientX);
        const y = viewport.top + frame.clientTop + (clicked ? event.clientY : rectangles[0]?.bottom ?? event.clientY);
        menu.hidden = false;
        menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
        menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;
        $("context-comment").focus({ preventScroll: true });
    }
    function prInfo() {
        const pr = snapshot?.pr;
        $("publish").disabled = !!pr && !prOpen();
        $("sync-pr").hidden = !pr || pr.state !== "open" || !!snapshot.stale || snapshot.needsRefresh ||
            !pr.checkoutHead || pr.checkoutHead === pr.head;
        $("sync-pr").disabled = !!snapshot?.syncPending;
        $("pr-unlinked").hidden = !!pr; $("pr-linked").hidden = !pr;
        $("pr-tools").textContent = pr ? `PR #${pr.number}` : "No PR linked";
        $("pr-tools").title = pr ? `Open pull request actions for ${pr.repo} #${pr.number}.` :
            "Open the pull request dialog to link a PR or share a review.";
        const info = $("pr-info");
        info.replaceChildren();
        if (pr) {
            const checkoutHead = pr.checkoutHead ?? pr.head;
            const comparison = {
                ahead: `Ahead of the PR by ${pr.ahead} unpublished ${pr.ahead === 1 ? "commit" : "commits"}.`,
                behind: `Behind the PR by ${pr.behind} ${pr.behind === 1 ? "commit" : "commits"}.`,
                diverged: `Diverged: ${pr.ahead} ahead and ${pr.behind} behind the PR.`,
                unknown: "The commits differ. Fetch the PR head to compare history.",
            };
            const readOnlyHint = checkoutHead === pr.head
                ? "This worktree uses a different branch. Use the PR branch for GitHub writes."
                : `${comparison[pr.relation] ?? "Different revisions."} PR head: ${pr.head.slice(0, 12)}. Local review and PR base diff remain available. Inline placement and GitHub writes are disabled.`;
            info.append(link(`#${pr.number} ${pr.title}`, pr.url), element("p",
                snapshot.stale ? `GitHub refresh failed: ${snapshot.stale}. Showing last known state.` :
                    pr.state === "closed" ? "This PR is closed; its threads are read-only." :
                    snapshot.needsRefresh ? "Refresh GitHub to verify this checkout." :
                    pr.readOnly ? `GitHub read-only at ${checkoutHead.slice(0, 12)}. ${readOnlyHint}` :
                        `Linked to ${pr.repo} · ${pr.head.slice(0, 12)}`, "hint"));
            if (snapshot.syncPending) info.append(element("p", "Sync requested. See Activity for the result.", "hint"));
        } else info.textContent = "Address local drafts without a PR, or link an open PR to share a review.";
    }

    function locate(anchor, thread) {
        const preview = getPreview(), doc = frame.contentDocument;
        if (!preview || !doc?.body) return null;
        const mapped = (file, line, endLine) => {
            const matches = Object.entries(preview.map).filter(([, value]) => file === value.file &&
                value.line <= line && (value.endLine ?? value.line) >= endLine);
            const span = ([, value]) => (value.endLine ?? value.line) - value.line;
            matches.sort((a, b) => span(a) - span(b));
            if (!matches.length || matches.length > 1 && span(matches[0]) === span(matches[1])) return null;
            return doc.getElementById(matches[0][0]);
        };
        if (anchor) {
            if (preview.base) {
                if (anchor.base !== preview.base) return null;
                if (anchor.fingerprint === preview.fingerprint) {
                    const node = byPath(doc.body, anchor.locator);
                    const range = anchoredRange(doc, anchor);
                    if (node && (range || !anchor.quote)) return { node, range };
                }
                const candidates = [...doc.querySelectorAll(BLOCK)].filter(node => plain(node.textContent) === anchor.context)
                    .map(node => ({ node, range: rangeFor(node, anchor.quote) })).filter(item => item.range);
                return candidates.length === 1 ? candidates[0] : null;
            }
            if (anchor.base && !anchor.sourceMapped) return null;
            if (anchor.needsReanchor) return null;
            if (anchor.fingerprint === preview.fingerprint) {
                if (anchor.sourceMapped) {
                    if (anchor.sourceHash !== preview.files[anchor.file]) return null;
                    const node = mapped(anchor.file, anchor.line, anchor.endLine);
                    return node && { node, range: rangeFor(node, anchor.currentQuote ?? anchor.quote) };
                }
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
        if (snapshot?.stale || !thread?.placement || preview.files[thread.path] !== thread.placement.sourceHash || thread.outdated || thread.side !== "RIGHT") return null;
        const node = mapped(thread.path, thread.placement.line, thread.placement.endLine);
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
            const marker = button(thread.key === active ? "◆" : "●", () => jump(thread.key, true), "Open this comment in the review pane.");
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
        const threads = [
            ...snapshot.drafts.filter(item => item.state !== "posted").map(item => ({
                ...item, key: localKey(item), author: "You", local: true, placement: locate(item.anchor), root: item.id,
            })),
            ...snapshot.threads.map(item => {
                const related = associated.get(item.id);
                const pin = locate(null, item);
                return { ...item, key: githubKey(item), placement: pin ? locate(related?.anchor, item) ?? pin : null,
                    sourceLine: item.placement?.line,
                    localRoot: related?.id,
                    replies: [...(related?.replies ?? []), ...item.replies],
                    anchor: related?.anchor,
                    originalAnchor: related?.originalAnchor,
                };
            }),
        ];
        const sort = $("thread-sort").value;
        if (sort !== "occurrence") {
            const time = thread => Date.parse(thread.created);
            return threads.sort((a, b) => {
                const left = time(a), right = time(b);
                if (Number.isNaN(left) || Number.isNaN(right)) return Number(Number.isNaN(left)) - Number(Number.isNaN(right));
                return sort === "newest" ? right - left : left - right;
            });
        }
        return threads.map(thread => {
            const placement = thread.placement;
            if (!placement) return { thread };
            const start = placement.range?.cloneRange() ?? placement.node.ownerDocument.createRange();
            if (!placement.range) start.selectNodeContents(placement.node);
            start.collapse(true);
            return { thread, start };
        }).sort((a, b) => {
            if (!a.start || !b.start) return Number(!a.start) - Number(!b.start);
            return a.start.compareBoundaryPoints(Range.START_TO_START, b.start) ||
                (a.thread.anchor?.line ?? a.thread.sourceLine ?? 0) - (b.thread.anchor?.line ?? b.thread.sourceLine ?? 0);
        }).map(({ thread }) => thread);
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
            if (current && !show?.disabled) show?.setAttribute("aria-current", "true");
            else show?.removeAttribute("aria-current");
        }
        paint(threads);
        if (toCard) {
            if (!document.getElementById(`thread-${key}`)) {
                revealed = key;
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

    async function savePreferences() {
        revealed = null;
        if (!snapshot) return;
        render(true);
        await call("comment-preferences", { filter: $("thread-filter").value, sort: $("thread-sort").value, listMode });
    }

    function threadCollapsed(thread) {
        const saved = collapsedThreads.get(`${getSpec()}:${thread.key}`);
        return saved?.resolved === Boolean(thread.resolved) ? saved.collapsed : Boolean(thread.resolved);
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
        if (thread.conversation) return "Local conversation";
        if (thread.state === "submitting") return "Submission pending verification · refresh";
        if (thread.state === "staged") return "Staged locally";
        return "Local draft";
    }
    const editableProposal = item => ["edit", "expanded", "rule"].includes(item.state) &&
        !item.stale && !item.applied && !item.appliedRule && !item.publishedReply;
    const pendingReply = item => (item.state === "reply" || item.applied || item.appliedRule) &&
        !item.publishedReply && !item.replyWrite;
    function threadCard(thread, open) {
        const card = element("article", undefined, `card thread${active === thread.key ? " current" : ""}`);
        card.id = `thread-${thread.key}`; card.tabIndex = -1;
        const header = element("div", undefined, "inline thread-meta");
        const body = element("div", undefined, "thread-content");
        body.id = `${card.id}-content`;
        const summary = element("span", plain(thread.body).slice(0, 160), "thread-summary");
        const label = thread.url ? link(thread.author ?? "GitHub", thread.url) : element("strong", thread.author);
        const toggle = button("", () => setCollapsed(!body.hidden));
        toggle.className = "thread-toggle";
        toggle.setAttribute("aria-controls", body.id);
        const chevron = element("span");
        chevron.setAttribute("aria-hidden", "true");
        toggle.append(chevron, summary);
        const setCollapsed = value => {
            collapsedThreads.set(`${getSpec()}:${thread.key}`, { resolved: Boolean(thread.resolved), collapsed: value });
            renderCollapsed(value);
        };
        function renderCollapsed(value) {
            body.hidden = value;
            card.classList.toggle("thread-collapsed", value);
            chevron.textContent = value ? "▸" : "▾";
            toggle.setAttribute("aria-expanded", String(!value));
            const action = value ? "Expand comment" : "Collapse comment";
            toggle.setAttribute("aria-label", `${action}: ${summary.textContent}`);
            toggle.title = action;
            summary.hidden = !value;
            label.hidden = value;
            badge.hidden = value && !thread.resolved;
        }
        const badge = element("span", thread.resolved ? "Resolved" : status(thread), "badge");
        const preview = element("div", undefined, "thread-preview");
        preview.append(toggle, label, badge);
        const actions = element("div", undefined, "inline thread-actions");
        header.append(preview, actions);
        if (batchEligible(thread, open)) actions.append(labeledCheck("Select", checked.has(thread.key), value => {
            if (value) checked.add(thread.key); else checked.delete(thread.key);
            $("address-selected").disabled = !checked.size;
        }));
        card.append(header, body);
        renderCollapsed(threadCollapsed(thread));
        const rule = thread.ruleStatus;
        if (rule?.id || rule?.pending) body.append(element("p", rule.id ? `${rule.id}${rule.pending ? " · revision requested" : " · repository rule"}` : "New repository rule requested", "hint"));
        if (rule?.error) body.append(element("p", rule.error, "hint"));
        if (rule && !thread.conversation && !thread.resolved && thread.state !== "submitting" && (thread.local || open)) {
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
            body.append(mark);
        }
        if (thread.anchor?.base) body.append(element("p", `PR base diff · ${thread.anchor.side} · ${thread.anchor.base.slice(0, 12)}`, "meta"));
        if (thread.anchor?.quote) body.append(element("blockquote", thread.anchor.quote));
        if (thread.fix?.reason) body.append(element("p", `Resolved locally: ${thread.fix.reason}`, "hint"));
        const original = thread.originalAnchor;
        if (original && original !== thread.anchor && (original.file !== thread.anchor?.file || original.line !== thread.anchor?.line || original.head !== thread.anchor?.head))
            body.append(element("p", `Originally: ${original.file ?? "rendered text"}${original.line ? `:${original.line}` : ""}${original.head ? ` · ${original.head.slice(0, 12)}` : ""}`, "meta"));
        body.append(element("p", thread.body, "body"));
        for (const reply of thread.replies) {
            const row = element("div", undefined, "reply");
            row.append(reply.url ? link(reply.author ?? "GitHub", reply.url) : element("p", reply.author, "meta"), element("p", reply.body, "body"));
            body.append(row);
        }
        const showHelp = thread.placement ? "Jump to this comment's anchor in the rendered document." :
            "This comment has no anchor in the current preview.";
        const show = button("Show in document", () => jump(thread.key, false), showHelp);
        show.className = "thread-jump";
        show.disabled = !thread.placement;
        const jumpControl = element("span", undefined, "thread-jump-control");
        const icon = element("span", "↗", "thread-jump-icon");
        icon.setAttribute("aria-hidden", "true");
        show.replaceChildren(icon, element("span", "Show in document", "thread-jump-label"));
        show.setAttribute("aria-label", "Show in document");
        if (show.disabled) jumpControl.title = showHelp;
        jumpControl.append(show);
        actions.append(jumpControl);
        if (thread.placement) {
            card.classList.add("thread-anchored");
            if (active === thread.key) show.setAttribute("aria-current", "true");
            body.addEventListener("click", event => {
                if (event.target.closest("button,a,input,label,textarea,select,summary")) return;
                const text = window.getSelection();
                if (text?.isCollapsed === false && card.contains(text.anchorNode)) return;
                jump(thread.key, false);
            });
        } else body.append(element("p", thread.anchor?.needsReanchor ? "The anchored text was edited. Select the current passage to re-anchor."
            : `Not pinned${thread.path ? ` · ${thread.path}:${thread.originalLine ?? thread.line ?? "file"}` : " · select a current passage to re-anchor"}`, "hint"));
        if (thread.note?.url) body.append(link("Open conversation note", thread.note.url));
        const more = element("details", undefined, "thread-tools");
        more.append(element("summary", "Thread actions"));
        const controls = element("div", undefined, "inline");
        more.append(controls); body.append(more);
        if (batchEligible(thread, open)) controls.append(button("Ask Copilot to address...", () => address(false, [thread.key]), "Ask Copilot to propose an edit or reply for this comment."));
        if (thread.local && ["draft", "staged"].includes(thread.state) && !thread.noteWrite) controls.append(button("Re-anchor", () => {
            setAnchorTarget(thread.root);
            notice("Select current text in the document, then choose Use selection as anchor.");
            frame.focus();
        }, "Attach this comment to a new selection in the document."));
        if (thread.local && !thread.conversation && ["draft", "staged"].includes(thread.state) && !thread.noteWrite) {
            if (!thread.resolved) controls.append(button(thread.state === "draft" ? "Stage draft" : "Unstage", async () => {
                await call("thread-update", { action: thread.state === "draft" ? "stage" : "unstage", id: thread.root });
                await update();
            }, thread.state === "draft" ? "Mark this draft for possible PR submission." : "Remove this comment from the staged review."));
            const edit = element("textarea"); edit.setAttribute("aria-label", "Edit comment text"); edit.hidden = true; edit.value = thread.body;
            const save = button("Save comment", async () => {
                await call("thread-update", { action: "edit", id: thread.root, body: edit.value }); await update();
            }, "Save the updated text of this local comment.");
            save.hidden = true;
            controls.append(button("Edit comment", () => { edit.hidden = save.hidden = false; edit.focus(); }, "Edit the text of this local comment."), button("Discard", async () => {
                if (!await confirmAction("Discard local comment?", "This removes the draft and its local replies.")) return;
                await call("thread-update", { action: "discard", id: thread.root }); await update();
            }, "Remove this local comment and its replies."));
            body.append(edit, save);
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
            }, thread.local ? "Save this reply in the local draft thread." : "Review and confirm posting this reply on GitHub.");
            send.hidden = reply.hidden;
            actions.append(button("Reply", () => {
                if (body.hidden) setCollapsed(false);
                reply.hidden = send.hidden = false; replyInputs.set(thread.key, reply.value); reply.focus();
            }, "Open the reply editor for this thread."));
            body.append(reply, send);
        } else if (snapshot.threadWrites[thread.id]) body.append(element("p", "Prior reply is not verified. Refresh GitHub before posting another reply.", "hint"));
        if (thread.state !== "submitting" && (thread.local || open && (thread.resolved ? thread.canUnresolve : thread.canResolve))) {
            const action = thread.resolved ? "Unresolve" : "Resolve";
            const resolve = button(action, async () => {
                const spec = getSpec(), pr = snapshot.pr, resolved = !thread.resolved;
                resolve.disabled = true;
                try {
                    if (!thread.local && !await confirmAction(`${action} this PR thread?`, `${action} the thread on PR #${pr.number}.`)) return;
                    if (spec !== getSpec()) return;
                    const updated = await call("thread-resolve", { key: thread.key, resolved, confirm: !thread.local, revision: pr && rev(pr) });
                    if (spec !== getSpec() || !snapshot) return;
                    ++request;
                    const collection = thread.local ? "drafts" : "threads";
                    snapshot = { ...snapshot, [collection]: snapshot[collection].map(item => item.id === thread.id ? { ...item, ...updated } : item) };
                    signature = "";
                    collapsedThreads.set(`${spec}:${thread.key}`, { resolved: updated.resolved, collapsed: updated.resolved });
                    render(true);
                    document.getElementById(card.id)?.querySelector(".thread-toggle")?.focus({ preventScroll: true });
                } finally { resolve.disabled = false; }
            }, `${action} this ${thread.local ? "local comment" : "GitHub review thread"}.`);
            actions.append(resolve);
        }
        for (const job of snapshot.batches) for (const item of job.items) {
            if (item.key === thread.key || item.key === `local:${thread.localRoot}`) body.append(batchItem(job, item));
        }
        for (const item of snapshot.requests ?? []) if (item.commentId === thread.root) body.append(requestCard(item, questionInputs));
        return card;
    }

    function render(force = false) {
        if (!snapshot) return;
        const container = $("comments");
        const focus = document.activeElement;
        if (!force && container.contains(focus) && (focus.matches("textarea,input") || focus.closest("details[open]"))) return false;
        beforeRender();
        const threads = allThreads();
        const open = prOpen();
        const present = new Set(threads.filter(item => batchEligible(item, open)).map(item => item.key));
        for (const key of checked) if (!present.has(key)) checked.delete(key);
        $("comment-count").textContent = String(threads.filter(item => !item.resolved).length);
        $("comment-count").hidden = !threads.length;
        $("stage-review").hidden = !snapshot.drafts.some(item => item.state === "draft" && !item.conversation && !item.resolved && !item.noteWrite);
        $("submit-review").hidden = !open || !snapshot.drafts.some(item => item.state === "staged" && !item.noteWrite && !item.resolved);
        $("post-note").hidden = !open || !snapshot.drafts.some(item => !item.conversation && !item.noteWrite && ["draft", "staged"].includes(item.state));
        $("address-all").disabled = !present.size || !!snapshot.work?.pending;
        $("address-all").hidden = !!snapshot.work?.enabled;
        $("address-selected").disabled = !checked.size;
        const filter = $("thread-filter").value;
        const visible = threads.filter(item => item.key === revealed || (listMode
            ? filter === "all" || filter === "resolved" && item.resolved || filter === "open" && !item.resolved || filter === "local" && item.local
            : item.key === active || item.placement));
        container.replaceChildren(...visible.map(item => threadCard(item, open)));
        if (!visible.length) container.append(element("p", threads.length ? "No threads in this view. Try All threads or change the filter." : "Select text and choose New comment.", "empty"));
        paint(threads);
        afterRender();
        return true;
    }

    function batchItem(job, item) {
        const row = element("section", undefined, "reply batch-item");
        const local = job.revision === null;
        const status = item.state === "queued" ? job.state : ["edit", "expanded", "reply"].includes(item.state) ? "Draft reply" : item.state;
        row.append(element("p", `Copilot · ${status}`, "meta"));
        if (item.body && !item.localReply && !item.publishedReply) row.append(element("p", item.body, "body"));
        if (item.applied) row.append(element("p", "Applied locally", "meta"));
        if (item.stale) row.append(element("p", "Source changed or overlaps another edit. Re-anchor if needed and request a new proposal.", "hint"));
        if (item.ruleRequest) {
            const { id, previous } = item.ruleRequest;
            row.append(element("p", `${previous ? "Revise" : "Create"} ${id}`, "meta"));
            if (item.appliedRule) row.append(element("p", "Rule saved locally", "meta"));
        }
        if (["complete", "applied"].includes(job.state) && ["edit", "expanded", "rule"].includes(item.state) && !item.applied && !item.appliedRule)
            row.append(button("Review change", () => reviewChange(item.id), "Open this proposal in the review window."));
        if (item.localReply || item.publishedReply) row.append(element("p", item.publishedReply ? "Reply posted on PR" : "Reply saved locally", "meta"));
        if (item.publishedReply?.url) row.append(link("View reply", item.publishedReply.url));
        if (item.replyError || item.replyWrite && !item.publishedReply) row.append(element("p", item.replyError ?? "Reply outcome unknown; refresh GitHub.", "hint"));
        if (item.state === "blocked" || item.stale || item.state === "queued" && ["failed", "cancelled"].includes(job.state))
            row.append(button("Request a new proposal...", () => address(false, [item.key]), "Ask Copilot to revisit this comment using the current source."));
        if (!local && prOpen() && pendingReply(item) &&
            ["complete", "applied", "cancelled"].includes(job.state)) row.append(button("Review this reply...", () => replyDialog(job.id, item.id, row), "Read this prepared reply before approving it."));
        return row;
    }

    function renderBatches() {
        const open = prOpen(), data = JSON.stringify([open, snapshot.batches]);
        if (data === conversationSignature) return;
        conversationSignature = data;
        const container = $("batches");
        container.replaceChildren(...snapshot.batches.toReversed().filter(job => job.error || ["queued", "running"].includes(job.state) ||
            job.items.some(editableProposal) || job.revision !== null && job.items.some(pendingReply)).map(job => {
            const local = job.revision === null;
            const card = element("article", undefined, "card batch");
            card.append(element("h3", `${local ? "Address local drafts" : "Address comments"} · ${job.state}`), element("p", `${job.items.filter(item => item.state !== "queued").length} of ${job.items.length} outcomes`, "meta"));
            if (job.error) card.append(element("p", job.error, "hint"));
            if (["queued", "running"].includes(job.state)) card.append(button("Cancel batch", async () => { await call("batch-cancel", { id: job.id }); await update(true); }, "Stop collecting proposals for this batch."));
            if (!local && open && ["complete", "applied", "cancelled"].includes(job.state) && job.items.some(pendingReply))
                card.append(button("Review prepared replies...", () => replyDialog(job.id), "Read and select prepared replies before approving them."));
            return card;
        }));
    }

    function replyResult(result) {
        notice(`${result.filter(item => item.state === "posted").length} posted · ${result.filter(item => item.state === "local").length} saved locally · ${result.filter(item => item.state === "failed").length} need attention`);
    }

    async function replyDialog(id, itemId, origin = $("batches")) {
        const ready = await call("batch-ready", { id });
        if (itemId) ready.entries = ready.entries.filter(item => item.id === itemId);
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
        }, "Send the checked replies to their threads, or save them locally if there is no GitHub thread."),
            button("Cancel", () => section.remove(), "Close reply review without sending anything."));
        origin.after(section);
        section.querySelector("textarea,button")?.focus();
    }

    async function update(force = false) {
        if (!getSpec()) return;
        const page = getPreview()?.page;
        const id = ++request, spec = getSpec(), next = await call("review", { page });
        if (id !== request || spec !== getSpec() || page !== getPreview()?.page) return;
        const nextSignature = JSON.stringify(next);
        snapshot = next;
        if (!preferencesLoaded) {
            const { filter = "all", sort = "occurrence", listMode: mode = false } = next.preferences ?? {};
            $("thread-filter").value = filter;
            $("thread-sort").value = sort;
            setMode(mode);
            preferencesLoaded = true;
        }
        onSnapshot(next.changes ?? [], next.changeFingerprint, next.ruleCheck, next.pr);
        if (!force && nextSignature === signature) return;
        const work = next.work;
        $("auto-address").checked = !!work?.enabled;
        $("auto-address").disabled = work?.owned === false;
        const progress = $("review-progress");
        progress.hidden = !work?.message;
        progress.textContent = work?.message ?? "";
        if (work?.pending) progress.append(" ", button("Cancel follow-up", async () => {
            await call("followup-cancel", { id: work.pending });
            await update(true);
        }, "Stop checking comments and repairing outstanding changes."));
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
    async function loadRemote(force = false) {
        const id = ++remoteRequest, spec = getSpec(), value = await call("review-refresh");
        if (id !== remoteRequest || spec !== getSpec()) return;
        await update(force === true);
        if (value.stale) notice(`GitHub refresh failed: ${value.stale}. Local drafts are unchanged.`, true);
    }
    function choosePR(choices) {
        const picker = $("pr-choice");
        picker.replaceChildren(new Option("Choose a pull request...", ""));
        for (const pr of choices) picker.add(new Option(`#${pr.number}: ${pr.title} (${pr.headRef} → ${pr.base})`, pr.url));
        picker.hidden = $("pr-choice-label").hidden = false;
        if (!$("pr-panel").open) $("pr-panel").showModal();
        picker.focus();
    }
    async function autoLink() {
        const spec = getSpec();
        if (!snapshot?.pr) {
            try {
                const result = await call("review-auto-link");
                if (getSpec() !== spec) return;
                if (result.choices?.length) { choosePR(result.choices); return; }
                if (result.reason) notice(result.reason);
                if (!result.pr) return;
            } catch (error) {
                notice(`Automatic PR linking unavailable: ${error.message} Local review is still available.`, true);
                return;
            }
        }
        await loadRemote(true);
    }
    async function address(all, keys = [...checked]) {
        const open = prOpen(), revision = open ? rev(snapshot.pr) : null;
        const scope = open ? "comments" : "local drafts";
        const count = allThreads().filter(item => batchEligible(item, open) && (all || keys.includes(item.key))).length;
        if (!count || !all && count !== new Set(keys).size)
            throw new Error("No matching open comments, or some selected comments are no longer eligible. Refresh or reopen the comment.");
        if (!await confirmAction(all ? "Address all open comments?" : "Address selected comments?",
            `Ask Copilot once to address ${all ? `eligible ${scope} for this specification (up to ${count})` : `${count} selected ${scope}`}. Marked rules include a document-wide review. Results are proposals only. Nothing is posted or published.`)) return;
        await call("batch-start", { all, keys, localOnly: !open, revision });
        checked.clear(); tab(null); await update(true);
        notice("Review batch queued. Proposals and draft replies will appear on the comments.");
    }
    async function startOrReanchor() {
        if (editingInPlace()) throw new Error("Save or cancel the inline edit first.");
        noteSelection();
        if (!editingAnchor) { startComposer(selection); return; }
        if (!selection) throw new Error("Select a current passage to re-anchor.");
        await call("thread-update", { ...selection, id: editingAnchor, action: "reanchor" });
        setAnchorTarget(null); await update(true);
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
        } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const items = [...$("selection-menu").querySelectorAll("button:not(:disabled)")];
            const index = items.indexOf(document.activeElement);
            items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        }
    });
    $("context-inline-edit").addEventListener("click", run(async () => {
        const selected = contextSelection;
        closeSelectionMenu();
        if (selected?.range) await editInPlace(selected.anchor, selected.range);
    }));
    $("context-comment").addEventListener("click", run(() => {
        const selected = contextSelection;
        closeSelectionMenu();
        if (selected) {
            if ($("comment-composer").hidden) focusOrigin = selected.origin;
            startComposer(selected.anchor);
        }
    }));
    for (const [command, ask] of [["edit-selection", false], ["context-ask", true]]) $(command).addEventListener("click", run(async () => {
        const selected = contextSelection;
        closeSelectionMenu();
        if (selected) await openSource(selected.anchor, ask);
    }));
    $("selection-comment").addEventListener("click", run(startOrReanchor));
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
            closeComposer(); active = `local:${result.id}`;
            notice(result.suggest ? "Comment saved locally. Use No PR linked to share feedback when ready." : "Comment saved locally.");
        } finally { $("save-comment").disabled = false; }
    }));
    $("context-view").addEventListener("click", run(() => { setMode(false); return savePreferences(); }));
    $("list-view").addEventListener("click", run(() => { setMode(true); return savePreferences(); }));
    $("thread-filter").addEventListener("change", run(savePreferences));
    $("thread-sort").addEventListener("change", run(savePreferences));
    $("pr-tools").addEventListener("click", () => {
        $("pr-notice").hidden = true;
        $("pr-tools").focus({ preventScroll: true });
        $("pr-panel").showModal();
    });
    $("close-pr").addEventListener("click", () => $("pr-panel").close());
    $("refresh-comments").addEventListener("click", run(loadRemote));
    $("pr-choice").addEventListener("change", () => { $("pr-target").value = $("pr-choice").value; });
    $("sync-pr").addEventListener("click", run(async () => {
        const spec = getSpec(), pr = snapshot.pr;
        if (!await confirmAction("Sync this worktree with the PR?",
            `Ask this session to fetch ${pr.repo} #${pr.number} and fast-forward only if the worktree is clean and behind. ` +
            `If you have local changes or unpublished commits, the session must ask before reconciling them. Nothing is pushed. ` +
            `Local: ${pr.checkoutHead.slice(0, 12)} · PR: ${pr.head.slice(0, 12)}.`) || spec !== getSpec()) return;
        const request = await call("operation", { kind: "sync-pr", confirm: true, prId: pr.id, revision: rev(pr), checkoutHead: pr.checkoutHead });
        syncQueued(request.id);
        await update(true);
        notice("Sync requested in this session. Review drafts are retained.");
    }));
    $("link-pr").addEventListener("click", run(async () => {
        const spec = getSpec();
        let target = $("pr-target").value.trim();
        if (!target) {
            const { pr, choices } = await call("review-discover");
            if (spec !== getSpec()) return;
            if (choices?.length) { choosePR(choices); return; }
            if (!pr) { notice("No matching open PR was found. Your drafts are still local."); return; }
            target = pr.url;
        }
        if (!await confirmAction("Link this pull request?", `${target}\nNothing will be posted.`) || spec !== getSpec()) return;
        await call("review-link", { target });
        await loadRemote();
        if (!snapshot.stale) notice("Pull request linked. Drafts are still local.");
    }));
    $("open-pr").addEventListener("click", run(async () => {
        const plan = await call("review-open");
        $("pr-create").hidden = false; $("pr-base").value = plan.base; $("pr-base").focus();
    }));
    $("prepare-pr").addEventListener("click", run(async () => {
        const plan = await call("review-open", { base: $("pr-base").value.trim() });
        if (!plan.head) throw new Error("Choose a base branch.");
        if (!await confirmAction("Open a draft pull request?", `${plan.repo}: ${plan.branch} -> ${plan.base}\n${plan.remoteHead === plan.head ? "No push needed." : `Authorize pushing only the confirmed topic SHA ${plan.head} to origin.`}\n\n${plan.commits}\nUncommitted files will not be published.`)) return;
        await call("operation", { ...plan, kind: "open-review", confirm: true }); $("pr-panel").close(); tab("drafts");
        notice("Draft PR request queued. Your drafts remain local; link the resulting PR once it is ready.");
    }));
    $("stage-review").addEventListener("click", run(async () => { await call("stage-all"); await update(true); notice("Comments staged locally."); }));
    function chooseFeedback(label, choices) {
        const field = element("label", label), picker = element("select");
        for (const [value, name] of choices) picker.add(new Option(name, value));
        field.append(picker);
        return { field, picker };
    }

    async function submit() {
        const plan = await call("review-submission");
        const eligible = plan.entries.filter(item => !item.reason);
        const included = eligible.map(item => `${item.path}:${item.line} · ${item.body.slice(0, 90)}`).join("\n");
        const excluded = plan.entries.filter(item => item.reason).map(item => `${item.body.slice(0, 90)} · ${item.reason}`).join("\n");
        const detail = `PR #${plan.pr.number} · ${plan.viewer}\n\n${eligible.length} eligible\n${included}\n\nExcluded:\n${excluded || "None"}`;
        if (!eligible.length) { notice(detail, true); return; }
        const choices = eligible.map(item => [item.id, `${item.path}:${item.line} · ${plain(item.body).slice(0, 90)}`]);
        if (plan.enabled && choices.length > 1) choices.push(["", "All eligible comments"]);
        const { field, picker } = chooseFeedback("Staged feedback to post", choices);
        if (!await confirmAction("Post staged feedback to GitHub?", detail, field)) return;
        const single = picker.value || undefined;
        const selected = single ? eligible.filter(item => item.id === single) : eligible;
        await call("review-submit", { single, confirm: true, revision: rev(plan.pr), viewer: plan.viewer,
            entries: selected.map(item => [item.id, item.body, item.path, item.line]) });
        await loadRemote();
    }
    $("submit-review").addEventListener("click", run(submit));
    $("post-note").addEventListener("click", run(async () => {
        const drafts = snapshot.drafts.filter(item => !item.conversation && !item.noteWrite && ["draft", "staged"].includes(item.state));
        if (!drafts.length) return;
        const { field, picker } = chooseFeedback("Local comment", drafts.map(item => [item.id, plain(item.body).slice(0, 120)]));
        if (!await confirmAction("Choose a conversation note", "This will not attach the comment to an inline location.", field)) return;
        const preview = await call("note-preview", { id: picker.value });
        if (!await confirmAction("Post this conversation note?", `Post as ${preview.viewer} on PR #${preview.pr.number}.\n\n${preview.body}`)) return;
        await call("note-post", { id: picker.value, viewer: preview.viewer, revision: rev(preview.pr), body: preview.body, confirm: true });
        await loadRemote();
    }));
    $("address-all").addEventListener("click", run(() => address(true)));
    $("auto-address").addEventListener("change", run(async () => {
        const checkbox = $("auto-address");
        checkbox.disabled = true;
        try {
            await call("auto-address", { enabled: checkbox.checked });
        } finally {
            checkbox.disabled = false;
            await update(true);
        }
    }));
    $("address-selected").addEventListener("click", run(() => address(false)));

    return {
        redraw() { render(true); },
        update, loadRemote, autoLink, noteSelection,
        async showComment(id) {
            tab(null);
            active = localKey({ id });
            revealed = active;
            await update(true);
            const card = document.getElementById(`thread-${active}`);
            card?.focus({ preventScroll: true });
            card?.scrollIntoView({ block: "nearest" });
        },
        composing: () => composerAnchor?.page,
        async stopWatching() {
            if (snapshot?.work?.owned !== false) await call("auto-address", { enabled: false });
        },
        hasUnsaved: () => !$("comment-composer").hidden && !!$("comment-body").value,
        clear() {
            closeSelectionMenu();
            preferencesLoaded = false; revealed = null;
            selection = null; setAnchorTarget(null); active = null; snapshot = null; checked.clear(); signature = ""; conversationSignature = "";
            $("comment-composer").hidden = true; $("comment-body").value = ""; composerAnchor = null;
            replyInputs.clear(); questionInputs.clear(); document.querySelector(".reply-review")?.remove();
            $("selection-comment").disabled = true;
        },
        mount(reader) {
            frame = reader;
            const doc = frame.contentDocument;
            if (!doc || mountedDoc === doc) return;
            mountedDoc = doc;
            selection = null;
            closeSelectionMenu();
            if (!mounted.has(doc)) {
                mounted.add(doc);
                doc.addEventListener("contextmenu", openSelectionMenu);
                doc.addEventListener("pointerdown", () => closeSelectionMenu());
                doc.addEventListener("selectionchange", noteSelection);
                doc.addEventListener("mouseup", noteSelection);
                doc.addEventListener("focusin", noteSelection);
                doc.addEventListener("keydown", shortcut);
                frame.contentWindow.addEventListener("scroll", () => { closeSelectionMenu(); paintMargin(); }, { passive: true });
            }
            resizeObserver?.disconnect();
            resizeObserver = new ResizeObserver(paintMargin);
            resizeObserver.observe(doc.documentElement);
            if (snapshot) render(true);
        },
    };
}

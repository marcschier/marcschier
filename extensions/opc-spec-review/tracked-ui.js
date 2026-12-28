function plainWording(text) {
    return !/[\r\n<>\\`*_~|{}\[\]&]/.test(text) && !/^\s*(?:[-+#]|\d+[.)])\s/.test(text);
}

function changedText(before, after) {
    let start = 0, end = 0;
    const shared = Math.min(before.length, after.length);
    while (start < shared && before[start] === after[start]) start++;
    while (start + end < shared && before.at(-1 - end) === after.at(-1 - end)) end++;
    return { start, before: before.slice(start, before.length - end), after: after.slice(start, after.length - end) };
}

export function trackedUI({ $, api, run, element, button, notice, frame, diff, confirmAction, rebuild, refresh, ready, getSpec }) {
    let changes = [], overlay = new Map(), marks = new Map(), current, visible = false, menuChange, busy = false;
    const callouts = new Set();
    let signature = "", fingerprint;
    const dialog = $("tracked-dialog"), drafts = new Map();
    let panelSignature, problem = "", showedProposals = false, rebuildSpec;

    function clearMarks() {
        for (const [node, { wrapper, text }] of overlay) {
            if (wrapper.isConnected) wrapper.replaceWith(node);
            if (node.data !== text) node.data = text;
        }
        for (const card of callouts) card.remove();
        callouts.clear();
        overlay = new Map();
        marks = new Map();
    }

    function locate(doc, item) {
        const block = doc.getElementById(item.anchor);
        const edit = item.edits[0];
        if (!block || !edit || item.complex || !plainWording(edit.original) || !plainWording(edit.replacement)) return null;
        const { original, replacement } = edit;
        const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let found;
        for (let node; (node = walker.nextNode());) {
            if (node.parentElement.closest(".src,nav,script,style")) continue;
            const start = node.data.indexOf(original);
            if (start < 0) continue;
            if (found || start !== node.data.lastIndexOf(original)) return null;
            found = { node, start };
        }
        if (!found || found.node.parentElement.closest("h1,h2,h3,h4,h5,h6,a,table,figure,pre,code,svg,math")) return null;
        const change = changedText(original, replacement);
        return { id: item.id, node: found.node, start: found.start + change.start,
            end: found.start + change.start + change.before.length, before: change.before, after: change.after };
    }

    function addCallout(doc, item) {
        const block = doc.getElementById(item.anchor);
        if (!block) return;
        const target = block.closest("table,figure,ul,ol,dl,pre") ?? block;
        if (target === doc.body || !doc.body.contains(target)) return;
        const card = doc.createElement("div");
        card.className = "tracked-mark tracked-callout";
        card.dataset.changeId = item.id;
        card.tabIndex = 0;
        const label = doc.createElement("strong");
        label.textContent = "Proposed source diff";
        card.append(label);
        for (const { file, original, replacement } of item.edits) {
            const heading = doc.createElement("div");
            heading.textContent = file;
            const parts = item.complex ? { before: original, after: replacement } : changedText(original, replacement);
            card.append(heading);
            for (const [tag, text] of [["del", parts.before], ["ins", parts.after]]) {
                if (!text) continue;
                const line = doc.createElement(tag);
                line.textContent = text;
                card.append(line);
            }
        }
        target.before(card);
        callouts.add(card);
        marks.set(item.id, card);
    }

    function paint() {
        clearMarks();
        const doc = frame.contentDocument;
        if (!visible || !ready(fingerprint) || !doc?.body) return;
        const groups = new Map();
        for (const item of changes) {
            if (!item.anchor || item.stale || item.error) continue;
            const range = locate(doc, item);
            if (!range) continue;
            if (!groups.has(range.node)) groups.set(range.node, []);
            groups.get(range.node).push(range);
        }
        for (const [node, ranges] of groups) {
            ranges.sort((a, b) => a.start - b.start);
            const text = node.data, wrapper = doc.createElement("span");
            let cursor = 0;
            for (const [index, edit] of ranges.entries()) {
                const next = ranges[index + 1], prior = ranges[index - 1];
                if (prior && (prior.end > edit.start || prior.start === edit.start) ||
                    next && (edit.end > next.start || edit.start === next.start)) continue;
                wrapper.append(text.slice(cursor, edit.start));
                const mark = doc.createElement("span");
                mark.className = "tracked-mark";
                mark.dataset.changeId = edit.id;
                mark.tabIndex = 0;
                for (const [tag, value] of [["del", edit.before], ["ins", edit.after]]) if (value) {
                    const part = doc.createElement(tag);
                    part.textContent = value;
                    mark.append(part);
                }
                wrapper.append(mark);
                marks.set(edit.id, mark);
                cursor = edit.end;
            }
            if (!wrapper.childNodes.length) continue;
            wrapper.append(text.slice(cursor));
            node.replaceWith(wrapper);
            overlay.set(node, { wrapper, text });
        }
        for (const item of changes) {
            if (item.anchor && !item.stale && !item.error && !marks.has(item.id)) addCallout(doc, item);
        }
    }

    function hideMenu() {
        $("tracked-menu").hidden = true; menuChange = null;
    }

    function choose(id, scroll = false) {
        current = id;
        problem = "";
        hideMenu();
        render();
        if (scroll) marks.get(id)?.scrollIntoView({ block: "center" });
    }

    function open(id, scroll = false) {
        if (id && !changes.some(change => change.id === id)) {
            notice("This proposal is no longer pending.", true);
            return;
        }
        if (!dialog.open) {
            showedProposals = false;
            dialog.showModal();
        }
        choose(id ?? current, scroll);
    }

    function changeDetails(item) {
        const details = element("div");
        for (const edit of item.edits) {
            details.append(element("h3", edit.file));
            if (edit.relatedReason) details.append(element("p", edit.relatedReason, "hint"));
            details.append(diff(edit.original, edit.replacement));
        }
        return details;
    }

    async function decide(id, accept) {
        const item = changes.find(change => change.id === id);
        if (!item || busy || item.error || (accept && (item.stale || item.wait))) return;
        busy = true;
        problem = "";
        hideMenu();
        render();
        const spec = getSpec();
        try {
            const draft = drafts.get(id);
            const replacements = accept && draft?.version === item.version ? draft.texts : undefined;
            await api("change-decide", { id, batchId: item.batchId, accept, replacements, version: item.version });
            drafts.delete(id);
            if (accept) rebuildSpec = spec;
            await refresh();
            notice(accept ? "Change accepted locally." : "Change rejected. No source was changed.");
        } catch (error) {
            problem = error.message;
        } finally { busy = false; render(); }
    }

    function render() {
        const index = changes.findIndex(change => change.id === current);
        const item = changes[index], panel = $("tracked-change");
        $("preview-view").querySelector('[value="tracked"]').textContent = `Tracked changes${changes.length ? ` (${changes.length})` : ""}`;
        $("review-changes").hidden = !changes.length;
        $("tracked-close").disabled = busy;
        $("apply-all-changes").disabled = busy || !changes.some(change => !change.error);
        $("tracked-prev").disabled = busy || index <= 0;
        $("tracked-next").disabled = busy || index < 0 || index === changes.length - 1;
        $("tracked-position").textContent = item ? `${index + 1} of ${changes.length}` : "No pending changes";
        for (const [id, mark] of marks) mark.classList.toggle("tracked-current", id === current);
        if (!dialog.open) return;
        if (item) showedProposals = true;
        else if (showedProposals && !busy && !changes.length) {
            dialog.close();
            if (document.activeElement === document.body) $("preview-view").focus({ preventScroll: true });
            if (problem) notice(problem, true);
            return;
        }
        const key = JSON.stringify([item, problem, busy]);
        if (key === panelSignature) return;
        panelSignature = key;
        panel.replaceChildren();
        if (problem) {
            const alert = element("p", problem, "notice error");
            alert.setAttribute("role", "alert");
            panel.append(alert);
        }
        if (!item) { panel.append(element("p", "No pending proposals.", "hint")); return; }
        panel.append(element("p", item.body, "body"));
        if (item.error) panel.append(element("p", item.error, "hint"));
        if (item.wait) panel.append(element("p", item.wait, "hint"));
        if (item.stale) panel.append(element("p", "Source changed. Reject this suggestion and request a new one.", "hint"));
        else if (rebuildSpec) panel.append(element("p", "The preview will rebuild when you close this window.", "hint"));
        else if (!item.error && !marks.has(item.id)) panel.append(element("p", "This change has no location in the current rendered preview. Review the source diff here.", "hint"));
        const draft = drafts.get(item.id);
        const texts = draft?.version === item.version ? draft.texts : item.edits.map(edit => edit.replacement);
        for (const [index, edit] of item.edits.entries()) {
            const pair = element("div", undefined, "proposal-columns");
            const original = element("div");
            original.append(element("strong", "Current text"), element("pre", edit.original));
            const proposed = element("label", "Proposed text");
            const input = element("textarea");
            input.value = texts[index]; input.rows = 2; input.spellcheck = false;
            input.readOnly = busy || !!item.stale || !!item.error || edit.file === "rules.md";
            if (edit.file === "rules.md") input.title = "Rule text is reviewed as part of the structured rule proposal.";
            input.addEventListener("input", () => {
                texts[index] = input.value;
                if (texts.every((value, i) => value === item.edits[i].replacement)) drafts.delete(item.id);
                else drafts.set(item.id, { version: item.version, texts });
            });
            proposed.append(input);
            pair.append(original, proposed);
            panel.append(element("h3", edit.file));
            if (edit.relatedReason) panel.append(element("p", edit.relatedReason, "hint"));
            panel.append(pair);
        }
        if (!item.error) {
            const actions = element("div", undefined, "inline");
            const accept = button("Apply locally", () => decide(item.id, true), item.wait ??
                (item.stale ? "This suggestion no longer matches the source." : "Apply this suggestion to the local Markdown."));
            const reject = button("Reject proposal", () => decide(item.id, false), "Discard this suggestion without changing the source.");
            accept.disabled = busy || !!item.stale || !!item.wait; reject.disabled = busy;
            actions.append(accept, reject);
            panel.append(actions);
        }
    }

    $("tracked-prev").addEventListener("click", () => choose(changes[changes.findIndex(item => item.id === current) - 1]?.id, true));
    $("tracked-next").addEventListener("click", () => choose(changes[changes.findIndex(item => item.id === current) + 1]?.id, true));
    $("tracked-close").addEventListener("click", () => { if (!busy) dialog.close(); });
    dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
    dialog.addEventListener("close", run(async () => {
        panelSignature = null;
        if (dialog.open || !rebuildSpec) return;
        const spec = rebuildSpec;
        rebuildSpec = undefined;
        if (spec === getSpec()) await rebuild();
    }));
    $("tracked-open").addEventListener("click", () => open(menuChange));
    $("apply-all-changes").addEventListener("click", run(async () => {
        const spec = getSpec();
        if (!spec || busy) return;
        busy = true;
        render();
        try {
            const plan = await api("changes-plan", { spec });
            if (!plan.changes.length) { notice("No pending changes to apply."); return; }
            const details = element("div");
            for (const change of plan.changes) {
                const row = element("details");
                row.append(element("summary", `${change.complex ? "Complex" : "Individual"}: ${change.body.slice(0, 180)}`), changeDetails(change));
                details.append(row);
            }
            const github = plan.changes.some(change => change.thread?.startsWith("github:"));
            const custom = plan.changes.some(change => drafts.get(change.id)?.version === change.version);
            const message = `Apply ${plan.changes.length} proposals locally, individual changes first, then complex ones. Resolve their comments and ask Copilot to check other open local comments against the actual edits. For conflicts, automatically request and apply verified repairs within this approval.${github ? ` This includes resolving eligible GitHub threads on PR #${plan.pr?.number ?? "?"} for directly applied proposals only.` : ""} No replies are posted and no source is published.${custom ? " Apply all uses the original proposals, not your unapplied edits in the review window." : ""}`;
            if (!await confirmAction("Apply all changes and resolve their comments?", message, details) || spec !== getSpec()) return;
            notice("Applying reviewed changes...");
            const result = await api("changes-apply", { spec, token: plan.token, confirm: true });
            const summary = `${result.applied.length} applied · ${result.resolved.length} comments resolved · ${result.remaining} changes still pending${result.message ? ` · ${result.message}` : ""}`;
            const errors = [...result.failed, ...result.resolutionErrors].map(item => item.error);
            try {
                if (spec === getSpec() && result.applied.length) await rebuild();
                if (spec === getSpec()) await refresh();
            } catch (error) { errors.push(error.message); }
            notice(errors.length ? `${summary}\n${[...new Set(errors)].join("\n")}` : summary, errors.length > 0);
        } finally { busy = false; render(); }
    }));
    document.addEventListener("pointerdown", event => { if (!$("tracked-menu").contains(event.target)) hideMenu(); });
    document.addEventListener("keydown", event => { if (event.key === "Escape") hideMenu(); });

    return {
        open,
        close() { if (dialog.open) dialog.close(); },
        clear: clearMarks,
        repaint() { paint(); render(); },
        update(next, nextFingerprint) {
            const value = JSON.stringify([nextFingerprint, next]);
            if (value === signature) return;
            signature = value;
            fingerprint = nextFingerprint;
            const index = changes.findIndex(item => item.id === current);
            changes = next;
            // Keep wording edits across navigation and dismissals, but never carry them to a changed proposal.
            if (next.length) for (const item of next) if (drafts.has(item.id) && drafts.get(item.id).version !== item.version) drafts.delete(item.id);
            if (!changes.some(item => item.id === current)) current = changes[Math.min(Math.max(0, index), changes.length - 1)]?.id;
            hideMenu();
            paint();
            render();
        },
        show(value) {
            if (visible === value) return;
            visible = value;
            hideMenu();
            paint();
            render();
        },
        mount(doc) {
            doc.addEventListener("click", event => {
                const mark = event.target.closest("[data-change-id].tracked-mark");
                if (mark && marks.get(mark.dataset.changeId) === mark) open(mark.dataset.changeId);
            });
            doc.addEventListener("contextmenu", event => {
                const mark = event.target.closest("[data-change-id].tracked-mark"), id = mark?.dataset.changeId;
                if (!mark || marks.get(id) !== mark || busy) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                choose(id);
                menuChange = id;
                const menu = $("tracked-menu");
                const rect = frame.getBoundingClientRect();
                menu.hidden = false;
                menu.style.left = `${Math.max(4, Math.min(rect.left + frame.clientLeft + event.clientX, window.innerWidth - menu.offsetWidth - 4))}px`;
                menu.style.top = `${Math.max(4, Math.min(rect.top + frame.clientTop + event.clientY, window.innerHeight - menu.offsetHeight - 4))}px`;
                $("tracked-open").focus({ preventScroll: true });
            }, true);
            doc.addEventListener("keydown", event => {
                if (event.key === "Escape") hideMenu();
                if (event.key === "Enter" || event.key === " ") {
                    const id = event.target.dataset?.changeId;
                    if (marks.get(id) === event.target) { event.preventDefault(); open(id); }
                }
            });
            doc.addEventListener("pointerdown", hideMenu);
            frame.contentWindow.addEventListener("wheel", hideMenu, { passive: true });
            paint();
            render();
        },
    };
}

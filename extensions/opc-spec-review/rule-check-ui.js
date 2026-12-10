import { rangeFor } from "./review-ui.js";

export function ruleCheckUI({ $, api, run, element, button, frame, getSpec, getPreview, refresh, tab }) {
    const start = $("rule-check-start"), fix = $("rule-check-fix"), clear = $("rule-check-clear");
    const list = $("rule-findings"), status = $("rule-check-status"), count = $("rule-check-count");
    const tooltip = $("rule-violation-tooltip");
    let report, signature, busy = false, selected, ranges = new Map(), mountedDoc;
    const hideTooltip = () => { tooltip.hidden = true; };

    function paint() {
        const doc = frame.contentDocument, win = frame.contentWindow;
        const highlights = win?.CSS?.highlights;
        ranges = new Map();
        if (!highlights) return;
        hideTooltip();
        highlights.delete("rule-violations");
        highlights.delete("rule-violation-current");
        if (!report || report.stale || report.fingerprint !== getPreview()?.fingerprint || !doc?.body) return;
        for (const finding of report.findings ?? []) {
            if (!finding.anchor) continue;
            const block = doc.getElementById(finding.anchor);
            const quote = (finding.quote ?? finding.original).replace(/\s+/g, " ").trim();
            const range = rangeFor(block, quote);
            if (range) ranges.set(finding.id, range);
        }
        if (ranges.size) highlights.set("rule-violations", new win.Highlight(...ranges.values()));
        if (ranges.has(selected)) {
            const current = new win.Highlight(ranges.get(selected));
            current.priority = 2;
            highlights.set("rule-violation-current", current);
        }
    }

    function jump(id, anchor) {
        selected = id;
        paint();
        const range = ranges.get(id);
        const target = range?.startContainer.parentElement ?? frame.contentDocument?.getElementById(anchor);
        target?.scrollIntoView({ block: range ? "nearest" : "center", behavior: "instant" });
        if (range) {
            const rect = range.getBoundingClientRect(), win = frame.contentWindow;
            win.scrollBy({ top: rect.top + rect.height / 2 - win.innerHeight / 2, behavior: "instant" });
        }
        for (const row of list.querySelectorAll("[data-finding]")) row.classList.toggle("current", row.dataset.finding === id);
    }

    function render() {
        const findings = report?.findings ?? [];
        start.disabled = busy || !getPreview() || report?.state === "running";
        fix.disabled = busy || !getPreview() || report?.stale || !!report?.staged || !findings.some(item => item.replacement !== undefined);
        clear.disabled = !report || busy;
        count.hidden = !findings.length || !!report?.stale;
        count.textContent = findings.length;
        const signatureNow = JSON.stringify([report, [...ranges.keys()]]);
        if (signatureNow === signature) return;
        signature = signatureNow;
        status.textContent = report?.stale ? "The preview or rules changed. Clear these results and validate again." :
            report?.state === "running" ? "Copilot is reviewing the worktree. Results will appear here." :
            report?.state === "failed" ? report.error :
            report?.state === "complete" ? `${findings.length ? `${findings.length} findings · ${ranges.size} underlined in the preview` : "No findings in the reviewed ranges"}${report.gaps.length ? " · Incomplete coverage" : ""}${report.staged ? ` · ${report.staged} fixes prepared` : ""}` :
            "Check the rendered specification and its source against the repository’s numbered rules.";
        list.replaceChildren();
        if (report?.notes) list.append(element("p", report.notes, "hint rule-check-notes"));
        if (report?.gaps?.length) {
            const details = element("details");
            details.append(element("summary", "Unread source ranges"));
            const gaps = element("ul");
            for (const { file, first, last } of report.gaps) gaps.append(element("li", `${file}:${first}–${last}`));
            details.append(gaps);
            list.append(details);
        }
        for (const item of findings) {
            const row = element("article", undefined, `card rule-finding${selected === item.id ? " current" : ""}`);
            row.dataset.finding = item.id;
            const meta = element("div", undefined, "inline");
            meta.append(element("strong", `${item.rule} · ${item.title}`), element("span", item.decision ? "Decision needed" :
                item.replacement !== undefined ? "Proposed correction" : "Review manually", "badge"));
            row.append(meta, element("p", item.impact), element("blockquote", item.quote ?? item.original),
                element("p", `${item.file}:${item.first}${item.last !== item.first ? `–${item.last}` : ""}`, "meta"));
            if (!report.stale && item.anchor && frame.contentDocument?.getElementById(item.anchor)) {
                const exact = ranges.has(item.id);
                row.append(button(exact ? "Show in document" : "Show clause", () => jump(item.id, item.anchor),
                    exact ? "Center this finding in the rendered document." : "Open the surrounding clause; the exact text could not be underlined."));
            }
            list.append(row);
        }
    }

    function command(action) {
        return run(async () => {
            busy = true;
            const spec = getSpec();
            render();
            try { await action(spec); }
            finally { busy = false; render(); }
        });
    }
    start.addEventListener("click", command(async spec => {
        await api("rule-check-start", { spec });
        if (getSpec() === spec) await refresh();
    }));
    clear.addEventListener("click", command(async spec => {
        await api("rule-check-clear", { spec });
        if (getSpec() === spec) await refresh();
    }));
    fix.addEventListener("click", command(async spec => {
        await api("rule-check-fix", { spec, id: report.id });
        if (getSpec() !== spec) return;
        await refresh();
        if (getSpec() === spec) tab("tracked");
    }));
    return {
        mount(doc) {
            if (doc === mountedDoc) return;
            mountedDoc = doc;
            doc.addEventListener("pointermove", event => {
                if (event.pointerType === "touch" || !ranges.size) { hideTooltip(); return; }
                const { clientX: x, clientY: y } = event;
                const hits = [];
                for (const item of report.findings) {
                    const range = ranges.get(item.id);
                    if (!range) continue;
                    const ancestor = range.commonAncestorContainer;
                    const owner = ancestor.nodeType === Node.ELEMENT_NODE ? ancestor : ancestor.parentElement;
                    if (!owner?.contains(event.target) && !event.target.contains?.(owner)) continue;
                    if ([...range.getClientRects()].some(fit => x >= fit.left && x <= fit.right && y >= fit.top && y <= fit.bottom))
                        hits.push(`${item.rule} · ${item.title}`);
                }
                if (!hits.length) { hideTooltip(); return; }
                tooltip.textContent = [...new Set(hits)].join("\n");
                tooltip.hidden = false;
                const frameRect = frame.getBoundingClientRect();
                const left = frameRect.left + frame.clientLeft + x, top = frameRect.top + frame.clientTop + y;
                tooltip.style.left = `${Math.max(8, Math.min(left + 12, window.innerWidth - tooltip.offsetWidth - 8))}px`;
                tooltip.style.top = `${Math.max(8, top + tooltip.offsetHeight + 18 < window.innerHeight ? top + 14 : top - tooltip.offsetHeight - 6)}px`;
            });
            doc.documentElement.addEventListener("pointerleave", hideTooltip);
            doc.addEventListener("scroll", hideTooltip, { capture: true, passive: true });
        },
        update(next) {
            const changed = JSON.stringify(next) !== JSON.stringify(report);
            if (next?.id !== report?.id) selected = undefined;
            report = next;
            if (changed) paint();
            render();
        },
        repaint() { paint(); render(); },
    };
}

import { rangeFor } from "./review-ui.js";

export function ruleCheckUI({ $, api, run, element, button, frame, getSpec, getPreview, refresh, tab }) {
    const start = $("rule-check-start"), fix = $("rule-check-fix"), clear = $("rule-check-clear");
    const list = $("rule-findings"), status = $("rule-check-status"), count = $("rule-check-count");
    const tooltip = $("rule-violation-tooltip");
    const phases = { rules: "By rule", sections: "By section", cross: "Cross-document", verify: "Verification", recheck: "Recheck" };
    const pause = $("rule-check-pause"), resume = $("rule-check-resume"), automatic = $("rule-check-auto");
    const verdicts = { compliant: "Compliant", notApplicable: "Not applicable", violation: "Violation",
        decision: "Decision needed", unchecked: "Unchecked" };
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

    function coverage() {
        const { id, rules, progress } = report;
        const details = element("details");
        details.append(element("summary", `Coverage: ${rules.length} rules · ${progress.sections} sections · ${progress.remaining} checks remaining`));
        if (report.compact) details.append(element("p", "By rule covers the applicable sections together. By section covers all relevant rules together.", "hint"));
        details.append(element("p", `${progress.candidates} literal matches · ${progress.exceptions} explained exceptions`, "hint"));
        const select = element("select"), rows = element("div");
        select.setAttribute("aria-label", "Show coverage for rule");
        for (const rule of rules) select.add(new Option(`${rule.id}: ${rule.title}`, rule.id));
        const load = run(async () => {
            const rule = select.value;
            const data = await api("rule-check-coverage", { spec: getSpec(), id, rule });
            if (!details.isConnected || rule !== select.value) return;
            rows.replaceChildren();
            for (const item of data) {
                const row = element("details");
                const checks = Object.keys(phases).filter(key => item[key]);
                const label = item.file ? `${item.id} · ${item.file}:${item.first}–${item.last} · ${item.title}` : item.title;
                row.append(element("summary", `${label} · ${checks.map(key => verdicts[item[key].outcome]).join(" / ")}`));
                for (const key of checks) row.append(element("p",
                    `${phases[key]}: ${verdicts[item[key].outcome]} · ${item[key].evidence ?? "Pending"}${item[key].excerpt ? ` · “${item[key].excerpt}”` : ""}`, "hint"));
                for (const match of item.exceptions ?? []) row.append(element("p",
                    `Exception at ${match.file}:${match.line}:${match.column} · “${match.original}” · ${match.reason}`, "hint"));
                rows.append(row);
            }
        });
        details.addEventListener("toggle", () => { if (details.open) load(); });
        select.addEventListener("change", load);
        details.append(select, rows);
        return details;
    }

    function render() {
        const findings = report?.findings ?? [];
        const running = report?.state === "running";
        pause.hidden = !running;
        resume.hidden = !report?.resumable || report.stale;
        pause.disabled = resume.disabled = busy;
        start.disabled = busy || !getPreview() || running && !report.stale || !resume.hidden;
        automatic.disabled = busy || running || !!report?.affected && !resume.hidden;
        if (running) automatic.checked = !!report.automatic;
        fix.disabled = busy || !getPreview() || report?.state !== "complete" || report.stale || !!report.staged ||
            !findings.some(item => item.replacement !== undefined);
        clear.disabled = !report || busy;
        count.hidden = !findings.length || !!report?.stale;
        count.textContent = findings.length;
        const signatureNow = JSON.stringify([report, [...ranges.keys()]]);
        if (signatureNow === signature) return;
        signature = signatureNow;
        const progress = report?.progress;
        status.textContent = report?.state === "awaitingRebuild" ? "Corrections applied. Changed sections will be checked on rebuild." :
            report?.stale ? "The preview or rules changed. Clear these results and validate again." :
            report?.state === "paused" ? `${report.error ?? "Paused."} ${progress.remaining} checks remaining · ${findings.length} findings` :
            report?.state === "running" ? `${phases[progress.pass]} · batch ${progress.batch} of ${progress.batches}${progress.retry ? ` · retry ${progress.retry}` : ""} · ${findings.length} findings` :
            report?.state === "failed" ? report.error :
            report?.state === "incomplete" ? `Incomplete review · ${progress.remaining} checks outstanding · ${findings.length} findings. Validate again before preparing fixes.` :
            report?.state === "complete" ? `${findings.length ? `${findings.length} findings · ${ranges.size} underlined in the preview` : "No findings in the reviewed ranges"}${report.staged ? ` · ${report.staged} fixes prepared` : ""}` :
            "Validate rules queues multiple Copilot requests. Pause keeps results. Clear discards them.";
        if (report?.appliedCount) status.textContent += ` · ${report.appliedCount} applied locally`;
        const previous = list.querySelector("details");
        const selectedRule = previous?.querySelector("select")?.value;
        list.replaceChildren();
        if (progress) {
            const matrix = coverage();
            if (previous?.open && report.rules.some(rule => rule.id === selectedRule)) {
                matrix.querySelector("select").value = selectedRule;
                matrix.open = true;
            }
            list.append(matrix);
        }
        if (report?.notes) list.append(element("p", report.notes, "hint rule-check-notes"));
        if (report?.gaps?.length) {
            const details = element("details");
            details.append(element("summary", "Unchecked rules and sections"));
            const gaps = element("ul");
            for (const { rule, pass, section, reason } of report.gaps)
                gaps.append(element("li", `${rule} · ${phases[pass]} · ${section}: ${reason}`));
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
            if (item.conflict) row.append(element("p", item.conflict, "hint"));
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
        await api("rule-check-start", { spec, automatic: automatic.checked });
        if (getSpec() === spec) await refresh();
    }));
    pause.addEventListener("click", command(async spec => {
        await api("rule-check-pause", { spec, id: report.id });
        if (getSpec() === spec) await refresh();
    }));
    resume.addEventListener("click", command(async spec => {
        await api("rule-check-resume", { spec, id: report.id, automatic: automatic.checked });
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
            if (next?.id !== report?.id || next?.state !== report?.state) automatic.checked = false;
            if (next?.id !== report?.id) selected = undefined;
            report = next;
            if (changed) paint();
            render();
        },
        repaint() { paint(); render(); },
    };
}

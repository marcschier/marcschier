import { reviewUI } from "./review-ui.js";
import { trackedUI } from "./tracked-ui.js";
import { ruleCheckUI } from "./rule-check-ui.js";

const $ = id => document.getElementById(id);
const token = location.pathname.split("/")[1];
const base = `/${token}/`;
let state, preview, selected, draftsSignature = "", currentSpec, busy = false, pendingSync;
let renderedPreview, renderedSpec, restorePosition;
const readerPositions = new Map();
const frame = $("document");
const baseDiffFrame = $("pr-base-document"), baseDiffToggle = $("pr-base-diff");
const previewView = $("preview-view");
let linkedPR, baseDiffPending = false, baseDiffBase, baseDiffRequest = 0, diffPage;
const activeReader = () => baseDiffFrame.hidden ? frame : baseDiffFrame;
const activePage = () => baseDiffFrame.hidden ? renderedSpec === currentSpec && renderedPreview : diffPage;
let inlineEdit;
const darkMode = $("dark-mode");
function applyTheme() {
    const theme = darkMode.checked ? "dark" : "light";
    document.documentElement.dataset.reviewTheme = theme;
    for (const reader of [frame, baseDiffFrame]) {
        const root = reader.contentDocument?.documentElement;
        if (root) root.dataset.reviewTheme = theme;
    }
}
applyTheme();
const pending = new Set(["queued", "proposed", "applying"]);
const layout = document.querySelector("main");
const divider = $("panel-divider");
let panelWidth = 390, panelDrag;
function panelLimits() {
    return { min: 320, max: Math.max(320, layout.clientWidth - 350 - divider.offsetWidth) };
}
function sizePanel(width = panelWidth) {
    const { min, max } = panelLimits();
    const clamped = Math.round(Math.max(min, Math.min(max, width)));
    layout.style.setProperty("--review-panel-width", `${clamped}px`);
    divider.setAttribute("aria-valuemax", String(max));
    divider.setAttribute("aria-valuenow", String(clamped));
    divider.setAttribute("aria-valuetext", `Comments pane ${clamped} pixels wide`);
    return clamped;
}
function finishPanelDrag() {
    if (!panelDrag) return;
    const { pointerId } = panelDrag;
    panelDrag = null;
    document.body.classList.remove("resizing-panel");
    if (divider.hasPointerCapture(pointerId)) divider.releasePointerCapture(pointerId);
}
divider.addEventListener("pointerdown", event => {
    if (event.button !== 0 || panelDrag) return;
    event.preventDefault();
    divider.focus({ preventScroll: true });
    panelDrag = { pointerId: event.pointerId, x: event.clientX, width: $("review-panel").getBoundingClientRect().width };
    divider.setPointerCapture(event.pointerId);
    document.body.classList.add("resizing-panel");
});
window.addEventListener("pointermove", event => {
    if (panelDrag?.pointerId === event.pointerId) panelWidth = sizePanel(panelDrag.width + panelDrag.x - event.clientX);
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    window.addEventListener(type, event => { if (panelDrag?.pointerId === event.pointerId) finishPanelDrag(); });
}
window.addEventListener("blur", finishPanelDrag);
divider.addEventListener("keydown", event => {
    const { min, max } = panelLimits();
    const width = $("review-panel").getBoundingClientRect().width;
    const step = event.shiftKey ? 50 : 10;
    const sizes = { ArrowLeft: width + step, ArrowRight: width - step, Home: min, End: max };
    if (!(event.key in sizes)) return;
    event.preventDefault();
    panelWidth = sizePanel(sizes[event.key]);
});
new ResizeObserver(() => {
    if (!divider.offsetWidth) finishPanelDrag();
    sizePanel();
}).observe(layout);
function ownerOf(node, map) {
    for (let value = node; value; value = value.parentElement) if (value.id && map[value.id]) return value;
    return null;
}
function headingText(owner) {
    const heading = owner.querySelector("h2,h3,h4,h5,h6,figcaption,caption")?.cloneNode(true);
    heading?.querySelectorAll(".label,.src,[data-thread-id]").forEach(node => node.remove());
    return heading?.textContent.trim() ?? "";
}
function readerBlocks(owner, map) {
    return [...owner.querySelectorAll("h2,h3,h4,h5,h6,p,li,pre,table,figure")]
        .filter(node => !node.closest("nav,header") && ownerOf(node, map) === owner);
}
function captureReader(frame = activeReader()) {
    const doc = frame.contentDocument, win = frame.contentWindow;
    if (frame.hidden || !renderedPreview || !doc?.body) return null;
    const map = frame === baseDiffFrame ? diffPage.map : renderedPreview.map;
    const blocks = [...doc.querySelectorAll("h2,h3,h4,h5,h6,p,li,pre,table,figure")]
        .filter(node => !node.closest("nav,header") && ownerOf(node, map) && node.getBoundingClientRect().bottom > 0);
    blocks.sort((a, b) => Math.abs(a.getBoundingClientRect().top) - Math.abs(b.getBoundingClientRect().top));
    const block = blocks[0], owner = block && ownerOf(block, map);
    return {
        x: win.scrollX, y: win.scrollY, outerX: window.scrollX, outerY: window.scrollY,
        file: owner && map[owner.id].file, heading: owner && headingText(owner),
        text: block?.textContent.trim(), tag: block?.tagName,
        index: owner ? readerBlocks(owner, map).indexOf(block) : -1,
        offset: block?.getBoundingClientRect().top,
        toc: doc.querySelector(".toc")?.scrollTop ?? 0,
    };
}
function restoreReader(position, frame = activeReader()) {
    if (!position || !renderedPreview) return;
    const doc = frame.contentDocument, win = frame.contentWindow;
    let y = position.y;
    const map = frame === baseDiffFrame ? diffPage.map : renderedPreview.map;
    const owners = Object.entries(map)
        .filter(([, location]) => location.file === position.file)
        .map(([id]) => doc.getElementById(id))
        .filter(owner => owner && headingText(owner) === position.heading);
    if (owners.length === 1) {
        const blocks = readerBlocks(owners[0], map);
        const matches = blocks.filter(node => node.tagName === position.tag && node.textContent.trim() === position.text);
        const block = matches.length === 1 ? matches[0] : blocks[position.index];
        if (block) y = win.scrollY + block.getBoundingClientRect().top - position.offset;
    }
    win.scrollTo({ left: position.x, top: y, behavior: "instant" });
    const toc = doc.querySelector(".toc");
    if (toc) toc.scrollTop = position.toc;
    window.scrollTo({ left: position.outerX, top: position.outerY, behavior: "instant" });
}
const histories = new Map();
function navigation() {
    const key = JSON.stringify([currentSpec, baseDiffBase]);
    if (!histories.has(key)) histories.set(key, { back: [], forward: [] });
    return histories.get(key);
}
function updateNavigation() {
    for (const direction of ["back", "forward"])
        $(`reader-${direction}`).disabled = !activePage() || !navigation()[direction].length || busy || baseDiffPending;
}
for (const direction of ["back", "forward"]) {
    $(`reader-${direction}`).addEventListener("click", () => {
        const history = navigation(), position = captureReader();
        if (!position || !history[direction].length) return;
        history[direction === "back" ? "forward" : "back"].push(position);
        restoreReader(history[direction].pop());
        updateNavigation();
    });
}
function followFragment(event, link) {
    const href = link?.getAttribute("href");
    if (!href?.startsWith("#")) return false;
    event.preventDefault();
    const doc = link.ownerDocument;
    const id = decodeURIComponent(href.slice(1));
    const target = id ? doc.getElementById(id) ?? doc.getElementsByName(id)[0] : doc.documentElement;
    if (!target) { notice("This link has no destination in this document.", true); return true; }
    const position = captureReader();
    if (position) {
        const history = navigation();
        history.back.push(position);
        history.forward.length = 0;
    }
    target.scrollIntoView({ block: "start", behavior: "instant" });
    updateNavigation();
    return true;
}
function notice(message, error = false) {
    const status = $("notice");
    status.textContent = message;
    status.classList.toggle("error", error);
    status.classList.remove("expanded");
    $("notice-toggle").hidden = !message.includes("\n") && status.scrollWidth <= status.clientWidth;
    $("notice-toggle").setAttribute("aria-expanded", "false");
    if ($("pr-panel").open) {
        const prStatus = $("pr-notice");
        prStatus.textContent = message;
        prStatus.classList.toggle("error", error);
        prStatus.hidden = false;
    }
}
function updateBaseDiffToggle() {
    updateNavigation();
    baseDiffToggle.disabled = busy || baseDiffPending || !!inlineEdit || renderedSpec !== currentSpec || !linkedPR;
    baseDiffToggle.title = !linkedPR ? "Link a pull request to compare its base." :
        "Compare this checkout with the PR base and comment on the redline.";
}
function exitBaseDiff() {
    ++baseDiffRequest;
    if (previewView.value === "base") previewView.value = "current";
    if (baseDiffFrame.hidden) return;
    baseDiffBase = undefined;
    diffPage = undefined;
    baseDiffFrame.hidden = true;
    baseDiffFrame.removeAttribute("src");
    frame.hidden = renderedSpec !== currentSpec;
    review.mount(frame);
    updateNavigation();
}
function tab(name) {
    if (name === "tracked") { showTracked(); return; }
    ruleCheck.repaint();
    document.querySelectorAll(".tab").forEach(item => { item.hidden = item.id !== `tab-${name}`; });
    document.querySelectorAll("[data-tab]").forEach(item => item.setAttribute("aria-expanded", String(item.dataset.tab === name)));
    if (name) $(`tab-${name}`)?.scrollIntoView({ block: "nearest" });
}
function showTracked(id) {
    if (inlineEdit) throw new Error("Save or cancel the inline edit first.");
    tracked.open(id);
}
async function api(action, input = {}) {
    const response = await fetch(`${base}api/${action}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Review-Key": token }, body: JSON.stringify(input) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
    return result;
}
function run(action) { return async event => { try { await action(event); } catch (error) { notice(error.message, true); } }; }
async function loadTheme() {
    try {
        darkMode.checked = await api("theme") === "dark";
        applyTheme();
    } finally { darkMode.disabled = false; }
}
darkMode.addEventListener("change", run(async () => {
    const theme = darkMode.checked ? "dark" : "light";
    darkMode.disabled = true;
    applyTheme();
    try { await api("theme", { theme }); }
    catch (error) {
        throw new Error(`Could not save appearance for future canvases. Your choice is active here. ${error.message}`);
    } finally { darkMode.disabled = false; }
}));
function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}
function button(text, action, help) {
    const node = element("button", text);
    if (help) node.title = help;
    node.addEventListener("click", run(action));
    return node;
}
function link(text, url) {
    const node = element("a", text);
    if (typeof url === "string" && url.startsWith("https://github.com/")) { node.href = url; node.target = "_blank"; node.rel = "noopener noreferrer"; }
    return node;
}
function confirmAction(title, text, details) {
    $("confirm-title").textContent = title; $("confirm-text").textContent = text;
    $("confirm-details").replaceChildren(...(details ? [details] : []));
    const dialog = $("confirm-dialog");
    dialog.showModal();
    return new Promise(resolve => {
        const done = value => { dialog.close(); $("confirm-details").replaceChildren(); $("confirm-yes").onclick = null; $("confirm-cancel").onclick = null; dialog.oncancel = null; resolve(value); };
        $("confirm-yes").onclick = () => done(true); $("confirm-cancel").onclick = () => done(false);
        dialog.oncancel = event => { event.preventDefault(); done(false); };
    });
}
async function refresh() {
    const spec = currentSpec;
    const next = await api("status", { spec });
    if (spec !== currentSpec) return;
    pendingSync ??= next.requests.find(item => item.kind === "sync-pr" && item.status === "queued")?.id;
    const sync = pendingSync && next.requests.find(item => item.id === pendingSync && item.status !== "queued");
    state = next;
    $("repository").textContent = `${state.root} | ${state.branch}`;
    $("undo").disabled = !state.undoAvailable;
    $("diagnostics").textContent = state.lastBuild?.output ?? "No build run yet.";
    $("draft-count").textContent = state.requests.filter(item => pending.has(item.status)).length || "";
    if (preview && (!state.previews.includes(currentSpec) || state.fingerprint && preview.fingerprint !== state.fingerprint)) {
        preview = null;
        ruleCheck.repaint();
        tracked.clear();
        $("ask").disabled = $("rewrite").disabled = $("manual").disabled = true;
    }
    const stale = activePage() && state.fingerprint && activePage().fingerprint !== state.fingerprint;
    $("source-changed").hidden = !stale;
    if (stale) $("preview-status").textContent = "Source changed. You can still comment. Rebuild to edit.";
    updateBaseDiffToggle();
    const signature = JSON.stringify(state.requests);
    if (signature !== draftsSignature) { draftsSignature = signature; await renderDrafts(); }
    if (sync) {
        pendingSync = undefined;
        await review.loadRemote(true);
        if (sync.status !== "completed") notice(sync.message ?? "Sync failed. See Activity.", true);
        else if (inlineEdit || review.hasUnsaved() || busy || $("tracked-dialog").open || !baseDiffFrame.hidden || spec !== currentSpec)
            notice("Worktree synchronized. Rebuild HTML when you are ready to refresh this view.");
        else await build();
    }
}
async function build() {
    if (busy) return;
    if (inlineEdit) throw new Error("Save or cancel the inline edit before rebuilding.");
    busy = true; $("build").disabled = true;
    exitBaseDiff();
    updateBaseDiffToggle();
    $("spec").disabled = true;
    notice("Rendering with the repository's pinned specification publisher...");
    try {
        preview = await api("build", { spec: currentSpec, composing: review.composing() });
        selected = null; $("source").value = ""; $("source").disabled = true;
        $("ask").disabled = $("rewrite").disabled = $("manual").disabled = true;
        $("selection-meta").textContent = "Highlight rendered text or click a source pencil.";
        $("quote").hidden = true;
        tracked.clear();
        if (renderedSpec && !frame.hidden) readerPositions.set(renderedSpec, captureReader());
        $("welcome").hidden = true; $("paper").hidden = frame.hidden = false;
        restorePosition = readerPositions.get(currentSpec);
        await new Promise((resolve, reject) => {
            const loaded = () => { clearTimeout(timer); resolve(); };
            const timer = setTimeout(() => { frame.removeEventListener("load", loaded); reject(new Error("Preview page did not finish loading.")); }, 60000);
            frame.addEventListener("load", loaded, { once: true });
            frame.src = `${base}render/${encodeURIComponent(currentSpec)}/index.html?page=${preview.page}`;
        });
        $("preview-status").textContent = `Built ${new Date(preview.built).toLocaleTimeString()}`;
        await review.update(true);
        notice("Preview ready. Select text to add a comment or edit the source.");
    } catch (error) {
        preview = null; $("preview-status").textContent = "Build failed - preview not editable";
        $("ask").disabled = $("rewrite").disabled = $("manual").disabled = true;
        $("selection-comment").disabled = true;
        throw error;
    } finally { busy = false; $("build").disabled = false; $("spec").disabled = false; await refresh(); }
}
function mapped(node) {
    if (!preview) return null;
    let value = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    while (value) { if (value.id && preview.map[value.id]) return value.id; value = value.parentElement; }
    return null;
}
async function select(anchor, quote = "") {
    if (!preview) throw new Error("Rebuild the preview before editing.");
    selected = await api("selection", { spec: currentSpec, anchor, quote, fingerprint: preview.fingerprint });
    $("source").value = selected.original;
    $("source").disabled = selected.generated;
    $("selection-meta").textContent = `${selected.file}:${selected.line}${selected.endLine ? `-${selected.endLine}` : ""}${selected.generated ? " | GENERATED: edit its owning source, not rendered text." : ""}`;
    $("selection-kind").textContent = selected.generated ? "(read-only owner)" : selected.exact ? "(exact selection)" : "(mapped block)";
    $("quote").textContent = quote; $("quote").hidden = !quote;
    $("rewrite").disabled = $("manual").disabled = selected.generated;
    $("ask").disabled = false;
    tab("edit");
    const anchorSelect = $("anchors");
    anchorSelect.replaceChildren(new Option("Insert cross-reference...", ""));
    // Only source anchors are offered; publication IDs are renumbered and must not be authored.
    for (const anchor of preview.anchors ?? []) anchorSelect.add(new Option(anchor, anchor));
    if (!selected.generated && !selected.exact && quote) notice("Formatted selection could not be mapped exactly. The complete mapped block is shown; Copilot will target the highlighted quote within it.");
}
async function editInPlace(anchor, range) {
    if (busy || inlineEdit || !baseDiffFrame.hidden || anchor.fingerprint !== preview?.fingerprint) return;
    const spec = currentSpec, snapshot = preview, original = range.startContainer;
    const start = range.startOffset, end = range.endOffset;
    const selection = await api("selection", { spec, anchor: anchor.element, quote: anchor.quote, fingerprint: anchor.fingerprint });
    if (busy || inlineEdit || preview !== snapshot || !baseDiffFrame.hidden || !original.isConnected ||
        original.data.slice(start, end) !== anchor.quote) throw new Error("The selection changed. Select the text again to edit it.");
    if (selection.generated || !selection.exact) throw new Error("This selection does not map to exact authored Markdown. Use Edit Markdown.");
    const doc = original.ownerDocument, origin = original.parentElement;
    const editor = doc.createElement("span");
    editor.className = "inline-wording";
    const input = doc.createElement("input");
    input.type = "text";
    input.setAttribute("aria-label", "Replacement text");
    input.maxLength = 4000;
    input.value = anchor.quote;
    const error = doc.createElement("span");
    error.className = "inline-wording-error";
    error.setAttribute("role", "alert");
    const save = doc.createElement("button"), cancel = doc.createElement("button");
    save.type = cancel.type = "button";
    save.textContent = "Save edit";
    save.title = "Save the replacement locally and rebuild the preview.";
    cancel.textContent = "Cancel";
    cancel.title = "Restore the original text without saving.";
    let saving = false;
    const before = doc.createTextNode(original.data.slice(0, start)), after = doc.createTextNode(original.data.slice(end));
    const close = () => {
        editor.replaceWith(original);
        before.remove();
        after.remove();
        inlineEdit = null;
        updateBaseDiffToggle();
        if (!origin.hasAttribute("tabindex")) origin.tabIndex = -1;
        origin.focus({ preventScroll: true });
        review.redraw();
    };
    async function commit() {
        if (saving) return;
        if (input.value === anchor.quote) { close(); return; }
        saving = input.readOnly = save.disabled = cancel.disabled = true;
        error.textContent = "";
        try {
            await api("inline-edit", { spec, anchor: anchor.element, quote: anchor.quote, sourceHash: selection.sourceHash,
                fingerprint: anchor.fingerprint, replacement: input.value });
        } catch (problem) {
            error.textContent = problem.message;
            input.readOnly = save.disabled = cancel.disabled = saving = false;
            input.focus({ preventScroll: true });
            return;
        }
        close();
        await build();
        notice("Inline edit saved locally.");
    }
    save.addEventListener("click", run(commit));
    cancel.addEventListener("click", close);
    editor.addEventListener("keydown", event => {
        if (event.isComposing || (event.key !== "Escape" && !(event.key === "Enter" && event.target === input))) return;
        event.preventDefault();
        event.stopPropagation();
        if (!saving) {
            if (event.key === "Escape") close();
            else void run(commit)();
        }
    });
    editor.append(input, save, cancel, error);
    inlineEdit = editor;
    updateBaseDiffToggle();
    frame.contentWindow.getSelection().removeAllRanges();
    original.replaceWith(before, editor, after);
    input.focus({ preventScroll: true });
    input.select();
}
frame.addEventListener("load", run(async () => {
    applyTheme();
    const doc = frame.contentDocument;
    if (!doc || !preview) return;
    renderedPreview = preview; renderedSpec = currentSpec;
    let exampleRequest = 0;
    doc.addEventListener("click", run(async event => {
        const source = event.target.closest("a.src");
        if (source) {
            event.preventDefault();
            const anchor = mapped(source);
            if (anchor) await select(anchor);
            else notice("No source mapping for this content.", true);
            return;
        }
        const anchor = event.target.closest("a[href]");
        if (anchor && !followFragment(event, anchor)) {
            event.preventDefault();
            const href = anchor.getAttribute("href");
            if (/^https?:\/\//i.test(href)) {
                window.open(href, "_blank", "noopener,noreferrer");
                return;
            }
            const target = new URL(href, doc.URL);
            if (!/^(?:[/\\]|[a-z][a-z\d+.-]*:)/i.test(href.trim()) && target.origin === location.origin &&
                target.pathname.startsWith(`${base}render/`) && /\.json(?:ld)?$/i.test(target.pathname)) {
                const request = ++exampleRequest;
                const response = await fetch(target, { redirect: "error" });
                if (frame.contentDocument !== doc || request !== exampleRequest) return;
                if (!response.ok) throw new Error("This example is not available in the local publication. Check its link or rebuild the preview.");
                const text = await response.text();
                if (frame.contentDocument !== doc || request !== exampleRequest) return;
                $("example-title").textContent = decodeURIComponent(target.pathname.split("/").at(-1));
                $("example-text").textContent = text;
                if (!$("example-dialog").open) $("example-dialog").showModal();
            } else notice("This link leaves the specification. Open the corresponding specification using the selector.");
        }
    }));
    review.mount(frame);
    tracked.clear();
    restoreReader(restorePosition);
    tracked.mount(doc);
    ruleCheck.mount(doc);
    ruleCheck.repaint();
    restorePosition = null;
}));
$("example-close").addEventListener("click", () => $("example-dialog").close());
baseDiffFrame.addEventListener("load", () => {
    applyTheme();
    if (!diffPage || baseDiffFrame.hidden) return;
    const doc = baseDiffFrame.contentDocument;
    diffPage.map = Object.fromEntries([...doc.querySelectorAll("[id]")].map(node => [node.id, { file: node.id }]));
    review.mount(baseDiffFrame);
    doc.addEventListener("click", run(event => {
        const link = event.target.closest("a[href]");
        if (!link || followFragment(event, link)) return;
        event.preventDefault();
    }));
});
previewView.addEventListener("change", run(async () => {
    if (previewView.value === "tracked") { exitBaseDiff(); tracked.show(true); return; }
    tracked.close();
    tracked.show(false);
    if (previewView.value !== "base") { exitBaseDiff(); notice("Showing the current specification."); return; }
    if (inlineEdit) { previewView.value = "current"; throw new Error("Save or cancel the inline edit first."); }
    const request = ++baseDiffRequest;
    baseDiffPending = true;
    updateBaseDiffToggle();
    try {
        notice("Rendering the PR base diff…");
        const result = await api("base-diff", { spec: currentSpec, composing: review.composing() });
        if (request !== baseDiffRequest) return;
        baseDiffBase = result.base;
        diffPage = { ...result, map: {}, files: {} };
        baseDiffFrame.src = result.url;
        baseDiffFrame.hidden = false;
        frame.hidden = true;
        notice(`PR base diff · ${result.base.slice(0, 12)} → current checkout. Select text on either side to comment.`);
    } catch (error) {
        if (request === baseDiffRequest) { exitBaseDiff(); throw error; }
    } finally {
        baseDiffPending = false;
        updateBaseDiffToggle();
    }
}));
async function requestEdit(manual) {
    if (!selected || selected.generated) throw new Error("Select authored Markdown first.");
    const instruction = manual ? "Manual source edit" : $("instruction").value.trim();
    if (!instruction) throw new Error("Describe the requested rewrite.");
    const request = await api("edit", {
        spec: currentSpec, anchor: selected.anchor, quote: selected.quote, sourceHash: selected.sourceHash, instruction,
        ...(manual ? { replacement: $("source").value } : {}),
    });
    if (manual) { await review.update(true); showTracked(request.id); }
    else await review.showComment(request.commentId);
    await refresh();
    notice(manual ? "Manual draft staged for review." : "Rewrite queued. Its proposal will appear on the comment.");
}
async function askSelection() {
    if (!selected) throw new Error("Select specification text first.");
    const instruction = $("instruction").value.trim();
    if (!instruction) throw new Error("Enter a question about the selection.");
    const renderedText = frame.contentDocument.getElementById(selected.anchor)?.innerText ?? selected.quote;
    const request = await api("question", { spec: currentSpec, anchor: selected.anchor, quote: selected.quote, sourceHash: selected.sourceHash, instruction, renderedText });
    await review.showComment(request.commentId);
    await refresh();
    notice("Question queued. Its answer will appear on the comment.");
}
function diff(before, after) {
    const old = before.split("\n"), next = after.split("\n");
    let start = 0, end = 0;
    while (start < old.length && start < next.length && old[start] === next[start]) start++;
    while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
    const block = element("div", undefined, "diff");
    block.append(element("p", `Changed range (${start} unchanged leading, ${end} trailing lines omitted)`, "hint"));
    block.append(element("pre", old.slice(start, old.length - end).map(line => `- ${line}`).join("\n") || "(no removed lines)", "before"));
    block.append(element("pre", next.slice(start, next.length - end).map(line => `+ ${line}`).join("\n") || "(no added lines)", "after"));
    return block;
}
function requestCard(item, inputs = new Map()) {
    const card = element("article", undefined, item.commentId ? "reply request" : "card");
    card.append(element("div", `${item.status.toUpperCase()} | ${item.kind}`, "meta"));
    if (item.id !== item.commentId) card.append(element("p", item.instruction));
    if (!item.commentId && item.file) card.append(element("p", `${item.file}:${item.line}`, "meta"));
    if (item.message) card.append(element("p", item.message, "body"));
    if (item.explanation) card.append(element("p", item.explanation));
    if (item.kind === "question" && item.status === "completed") {
        const followup = element("textarea");
        followup.dataset.questionInput = item.id; followup.rows = 3;
        followup.setAttribute("aria-label", "Follow-up question or requested change");
        followup.placeholder = "Ask another question, or describe the change you want based on this answer.";
        followup.value = inputs.get(item.id) ?? "";
        followup.addEventListener("input", () => inputs.set(item.id, followup.value));
        card.append(followup);
        card.append(button("Ask follow-up", async () => {
            if (!followup.value.trim()) throw new Error("Enter a follow-up question.");
            await api("question", { parentId: item.id, instruction: followup.value.trim() });
            inputs.delete(item.id); followup.value = ""; await review.update(true); await refresh();
            notice("Follow-up queued with this selection and its discussion history.");
        }, "Ask a follow-up using this answer as context."));
        if (!item.generated) card.append(button("Request change from answer", async () => {
            if (!followup.value.trim()) throw new Error("Describe the change you want based on this answer.");
            await api("edit", { questionId: item.id, instruction: followup.value.trim() });
            inputs.delete(item.id); followup.value = ""; await review.update(true); await refresh();
            notice("Change requested. Its proposal will appear on the comment.");
        }, "Ask Copilot to propose a source edit based on this answer."));
        else card.append(element("p", "You can ask follow-ups about generated content. To change it, edit its owning manifest or model through the source workflow.", "hint"));
    }
    if (item.status === "proposed") {
        if (item.stale) card.append(element("p", "The proposal no longer matches the source. Re-anchor the comment and request a new change.", "hint"));
        card.append(button("Review change", () => showTracked(item.id), "Open this proposal in the review window."));
    }
    const reject = async () => { await api("decide", { id: item.id, accept: false }); await review.update(true); await refresh(); };
    if (item.kind === "edit" && item.status === "queued") card.append(button("Cancel rewrite", reject, "Stop waiting for this rewrite."));
    if (item.kind === "question" && item.status === "queued") card.append(button("Cancel question", reject, "Stop waiting for an answer to this question."));
    if (item.status === "applying") card.append(element("p", "An interrupted save may have occurred. Undo accepted edit can recover it if no external edit intervened."));
    return card;
}
async function renderDrafts() {
    const container = $("drafts");
    const inputs = new Map([...container.querySelectorAll("[data-question-input]")].map(node => [node.dataset.questionInput, node.value]));
    const focusedId = document.activeElement?.dataset.questionInput;
    const caret = focusedId ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    const requests = state.requests.filter(item => !item.commentId);
    const cards = await Promise.all(requests.toReversed().map(async item => requestCard(item.status === "proposed" ||
        item.kind === "question" && item.status === "completed" ? await api("request", { id: item.id }) : item, inputs)));
    container.replaceChildren(...(cards.length ? cards : [element("p", "No source drafts yet.", "muted")]));
    if (focusedId) {
        const input = [...container.querySelectorAll("[data-question-input]")].find(node => node.dataset.questionInput === focusedId);
        input?.focus({ preventScroll: true });
        input?.setSelectionRange(...caret);
    }
}
const ruleCheck = ruleCheckUI({ $, api, run, element, button, frame, getSpec: () => currentSpec,
    getPreview: () => preview === renderedPreview ? preview : null, refresh: () => review.update(true), tab });
const tracked = trackedUI({ $, api, run, element, button, notice, frame, diff, confirmAction, rebuild: build,
    refresh: () => review.update(true), getSpec: () => currentSpec,
    ready: fingerprint => !!preview && renderedPreview === preview && preview.fingerprint === fingerprint });
const review = reviewUI({ $, api, run, element, button, link, confirmAction, notice, frame,
    syncQueued: id => { pendingSync = id; },
    getPreview: activePage, canEdit: () => !!preview && preview === renderedPreview && baseDiffFrame.hidden,
    getSpec: () => currentSpec, tab, diff, rebuild: build, requestCard,
    beforeRender: tracked.clear, afterRender: () => { tracked.repaint(); ruleCheck.repaint(); },
    reviewChange: showTracked, openSource: async (anchor, ask) => {
        await select(anchor.element, anchor.quote);
        (ask || selected.generated ? $("instruction") : $("source")).focus();
    },
    editInPlace, editingInPlace: () => !!inlineEdit,
    onSnapshot: (changes, fingerprint, findings, pr) => {
        if (baseDiffBase && pr?.baseHead !== baseDiffBase && pr?.baseHead !== linkedPR?.baseHead) {
            exitBaseDiff();
            notice("The PR base changed. Enable the PR base diff again to see the new comparison.");
        }
        linkedPR = pr;
        updateBaseDiffToggle();
        tracked.update(changes, fingerprint); ruleCheck.update(findings);
    } });
document.querySelectorAll("[data-tab]").forEach(node => node.addEventListener("click", () => {
    tab($(`tab-${node.dataset.tab}`).hidden ? node.dataset.tab : null);
}));
document.querySelectorAll(".overflow").forEach(menu => menu.addEventListener("click", event => {
    const command = event.target.closest("button");
    if (!command || command.disabled) return;
    const restoreFocus = command === document.activeElement;
    menu.open = false;
    if (restoreFocus) menu.querySelector("summary").focus();
}, { capture: true }));
document.querySelectorAll("[data-close-drawer]").forEach(node => node.addEventListener("click", () => {
    const active = document.querySelector("[data-tab][aria-expanded=true]");
    tab(null);
    (active?.closest(".overflow")?.querySelector("summary") ?? active)?.focus();
}));
$("find-toggle").addEventListener("click", () => {
    const tools = $("reader-tools");
    tools.hidden = !tools.hidden;
    $("find-toggle").setAttribute("aria-expanded", String(!tools.hidden));
    if (!tools.hidden) $("find").focus();
});
$("review-changes").addEventListener("click", run(() => showTracked()));
$("notice-toggle").addEventListener("click", () => {
    $("notice-toggle").setAttribute("aria-expanded", String($("notice").classList.toggle("expanded")));
});
document.querySelectorAll("[data-instruction]").forEach(node => {
    node.title = `Use this prompt: ${node.dataset.instruction}`;
    node.addEventListener("click", () => { $("instruction").value = node.dataset.instruction; });
});
$("build").addEventListener("click", run(async () => { await build(); await review.loadRemote(); }));
$("spec").addEventListener("change", run(async () => {
    if (inlineEdit) { $("spec").value = currentSpec; throw new Error("Save or cancel the inline edit before switching specifications."); }
    if (review.hasUnsaved()) { $("spec").value = currentSpec; throw new Error("Save or cancel the open comment before switching specifications."); }
    await review.stopWatching();
    exitBaseDiff();
    previewView.value = "current";
    tracked.close();
    tracked.show(false);
    tracked.clear();
    if (renderedSpec) readerPositions.set(renderedSpec, captureReader());
    currentSpec = $("spec").value; preview = null; selected = null;
    linkedPR = null;
    updateBaseDiffToggle();
    ruleCheck.update(null);
    review.clear();
    tracked.update([]);
    $("paper").hidden = frame.hidden = true; $("welcome").hidden = false;
    $("source").value = ""; $("source").disabled = true; $("ask").disabled = $("rewrite").disabled = $("manual").disabled = true;
    $("preview-status").textContent = "Build this specification to edit";
    await review.update(true);
    try { if (linkedPR) await build(); } finally { await review.loadRemote(); }
}));
$("rewrite").addEventListener("click", run(() => requestEdit(false)));
$("ask").addEventListener("click", run(askSelection));
$("manual").addEventListener("click", run(() => requestEdit(true)));
$("undo").addEventListener("click", run(async () => {
    if (inlineEdit) throw new Error("Save or cancel the inline edit before undoing another edit.");
    if (!await confirmAction("Undo last canvas edit?", "Restore the previous source only if the file has not changed since that edit. This does not rewrite Git history.")) return;
    await api("undo"); await build(); notice("Last accepted canvas edit undone locally.");
}));
$("publish").addEventListener("click", run(async () => {
    if (!await confirmAction("Publish accepted edits to GitHub?", "Authorize Copilot to validate, commit and push accepted source edits on this feature branch, then update its existing PR or create one using the repository template. Unrelated changes require separate approval.")) return;
    await api("operation", { kind: "publish", confirm: true }); $("pr-panel").close(); tab("drafts"); await refresh(); notice("Publishing queued in Copilot. The result or any approval/blocker will appear in the session and Drafts.");
}));
$("open-target").addEventListener("click", run(async () => {
    await api("operation", { kind: "open-target", target: $("target").value }); tab("drafts"); await refresh(); notice("Opening request queued in Copilot. This checkout stays unchanged.");
}));
$("insert-anchor").addEventListener("click", () => {
    if (!selected || selected.generated || !$("anchors").value) return;
    const source = $("source");
    source.setRangeText(`[](#${$("anchors").value})`, source.selectionStart, source.selectionEnd, "end"); source.focus();
});
const findInput = $("find");
let findDocument, findQuery, findIndex = -1;
function findMatches(doc, query) {
    const pattern = new RegExp(query.split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "giu");
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const blocks = "p,li,dd,dt,pre,td,th,h1,h2,h3,h4,h5,h6,caption,figcaption,blockquote,div,section,article,header,footer,main,summary";
    const matches = [];
    let block, text = "", parts = [];
    function collect() {
        for (const match of text.matchAll(pattern)) {
            const start = match.index, end = start + match[0].length;
            const first = parts.find(part => start < part.end), last = parts.find(part => end <= part.end);
            const range = doc.createRange();
            range.setStart(first.node, start - first.start);
            range.setEnd(last.node, end - last.start);
            matches.push(range);
        }
        text = "";
        parts = [];
    }
    for (let node; (node = walker.nextNode());) {
        const parent = node.parentElement;
        if (!node.length || parent.closest("nav,.toc,.src,script,style,[hidden],.tracked-callout") ||
            (parent.closest("details:not([open])") && !parent.closest("summary"))) continue;
        const owner = parent.closest(blocks) ?? doc.body;
        if (owner !== block) { collect(); block = owner; }
        parts.push({ node, start: text.length, end: text.length + node.length });
        text += node.data;
    }
    collect();
    return matches;
}
function findMatch(direction) {
    const reader = baseDiffFrame.hidden ? frame : baseDiffFrame;
    const query = findInput.value.trim(), doc = reader.contentDocument, win = reader.contentWindow;
    if (!query || !doc?.body || !preview || renderedPreview !== preview) return;
    if (doc !== findDocument || query !== findQuery) {
        findDocument = doc; findQuery = query; findIndex = -1;
    }
    const matches = findMatches(doc, query);
    const highlights = win.CSS.highlights;
    if (!matches.length) {
        highlights.delete("review-find");
        findIndex = -1;
        notice("No matches.");
        return;
    }
    findIndex = findIndex < 0 ? (direction > 0 ? 0 : matches.length - 1) :
        (findIndex + direction + matches.length) % matches.length;
    const range = matches[findIndex], highlight = new win.Highlight(range);
    highlight.priority = 1;
    highlights.set("review-find", highlight);
    notice(`Match ${findIndex + 1} of ${matches.length}`);
    range.startContainer.parentElement.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const box = range.getBoundingClientRect();
    win.scrollBy({ top: box.top + box.height / 2 - win.innerHeight / 2, behavior: "instant" });
}
$("find-previous").addEventListener("click", () => findMatch(-1));
$("find-next").addEventListener("click", () => findMatch(1));
findInput.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    findMatch(event.shiftKey ? -1 : 1);
});
findInput.addEventListener("input", () => {
    findIndex = -1;
    frame.contentWindow.CSS.highlights.delete("review-find");
    baseDiffFrame.contentWindow.CSS.highlights.delete("review-find");
});
run(async () => {
    await Promise.all([refresh(), run(loadTheme)()]);
    currentSpec = new URLSearchParams(location.search).get("spec") ?? state.specs[0].name;
    for (const spec of state.specs) $("spec").add(new Option(`${spec.number} - ${spec.name}`, spec.name));
    $("spec").value = currentSpec;
    let polling = false;
    setInterval(async () => {
        if (busy || polling || document.hidden) return;
        polling = true;
        try {
            const results = await Promise.allSettled([refresh(), review.update()]);
            const error = results.find(result => result.status === "rejected");
            if (error) notice(error.reason.message, true);
        } finally { polling = false; }
    }, 1800);
    await review.update();
    try { await build(); } finally { await review.autoLink(); }
})();

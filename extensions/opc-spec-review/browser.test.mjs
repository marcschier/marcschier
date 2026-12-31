import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ReviewWorkspace, digest } from "./workspace.mjs";
import { startServer } from "./server.mjs";
import { fixtureReport } from "./rule-check-fixture.mjs";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, timeout = 15000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const result = await fn(); if (result) return result; await sleep(40); }
    throw new Error("Browser condition timed out.");
}
test("rendered comments, reader position, and question-to-edit flow work through the canvas UI", async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "opc-review-browser-"));
    const profile = path.join(root, "browser");
    await mkdir(path.join(root, "source", "Demo"), { recursive: true });
    await mkdir(path.join(root, "_work", "docs", "Demo", "examples"), { recursive: true });
    await mkdir(path.join(root, "_work", "docs", "WoT-Binding", "examples"), { recursive: true });
    await writeFile(path.join(root, "_work", "docs", "Demo", "examples", "pump.json"), '{"name":"<b>Pump</b>"}');
    await writeFile(path.join(root, "_work", "docs", "WoT-Binding", "examples", "actions.jsonld"), '{"@id":"urn:demo"}');
    const source = Array.from({ length: 60 }, (_, i) =>
        `## Section ${i} {#section-${i}}\n\nParagraph ${i} explains a ${i === 13 ? "**requirement**" : "requirement"}.\n`).join("\n");
    await writeFile(path.join(root, "source", "Demo", "spec.md"), source);
    await writeFile(path.join(root, "source", "Demo", "manifest.json"), "{}");
    const workspace = new ReviewWorkspace(root, "feature", async () => "test-message", [{ name: "Demo", number: "OPC TEST" }], path.join(root, "state.json"), { version: 1, requests: [], accepted: [] });
    workspace.specs.push({ name: "WoT-Binding", number: "OPC TEST 2" });
    let renders = 0, failBuild = false;
    workspace.command = async (program, args) => {
        if (program === "git" && args[0] === "branch") return "feature\n";
        if (program === "git" && args[0] === "rev-parse") return "synthetic-head\n";
        assert.equal(program, "dotnet");
        if (failBuild) throw new Error("Deliberate publisher failure");
        const map = {};
        const text = await workspace.source("source/Demo/spec.md");
        const sections = text.split(/(?=^## )/m).filter(Boolean);
        let line = 1;
        const html = sections.map((value, i) => {
            map[`sec_${i}`] = { file: "source/Demo/spec.md", line, endLine: line + value.trimEnd().split("\n").length - 1, generated: false };
            line += value.split("\n").length - 1;
            const title = value.split("\n")[0].replace(/^## /, "").replace(/ \{#.*$/, "");
            const paragraph = value.split("\n")[2].replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
            return `<section id="sec_${i}"><h2>${title}<a class="src" data-src="source/Demo/spec.md" data-line="${map[`sec_${i}`].line}" href="#">Edit</a></h2><p>${paragraph}</p></section>`;
        }).join("");
        await writeFile(path.join(root, "_work", "docs", "Demo", "index.html"), `<!doctype html><html><head><style>
        :root{color-scheme:light dark;--text:#17191c;--muted:#5c636b;--surface:#f6f7f9;--surface-strong:#eceff2;--accent:#0b5fa5;--figure-page:transparent;--ins-soft:#e3f3ea}
        @media(prefers-color-scheme:dark){:root{--text:#e6e8eb;--muted:#a0a7af;--surface:#1c1f23;--surface-strong:#24282d;--accent:#6cb2f0;--figure-page:#fff;--ins-soft:#14291e}}
        body{margin:0;background:Canvas;color:var(--text)}section{height:320px;padding:12px;box-sizing:border-box}h2{margin:0}
        a{color:var(--accent)}pre{background:var(--surface)}th{background:var(--surface-strong)}.muted{color:var(--muted)}.figure-image{background:var(--figure-page)}ins{background:var(--ins-soft)}
        </style></head><body data-render="${++renders}">${html}<pre id="code">code</pre><table><tr><th>Heading</th></tr></table><p class="muted">Note</p><figure class="figure-image"><figcaption>Figure</figcaption></figure><ins id="publisher-insertion">Publisher redline</ins><input aria-label="Native control"><a id="local-example" href="examples/pump.json">Pump example</a><a id="sibling-example" href="../WoT-Binding/examples/actions.jsonld">Actions example</a><a id="unavailable-example" href="manifest.json">Not an example</a></body></html>`);
        await writeFile(path.join(root, "_work", "docs", "Demo", "test.stsmap.json"), JSON.stringify({ schema: 1, map }));
        return "Rendered fixture.";
    };
    const themeFile = path.join(root, "theme.txt");
    const server = await startServer(workspace, "Demo", "browser-test", themeFile);
    const browser = spawn(process.env.REVIEW_TEST_BROWSER ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", [
        "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
    ], { stdio: "ignore" });
    let ws, nextId = 0;
    const pending = new Map(), exceptions = [];
    const rpc = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
    });
    t.after(async () => {
        if (ws?.readyState === WebSocket.OPEN) { await rpc("Browser.close").catch(() => {}); ws.close(); }
        if (browser.exitCode === null) browser.kill();
        await server.close();
        await sleep(700);
        await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
    });
    const port = await until(async () => {
        try { return (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; }
        catch (error) { if (["ENOENT", "EBUSY"].includes(error.code)) return null; throw error; }
    });
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(targets.find(item => item.type === "page").webSocketDebuggerUrl);
    ws.addEventListener("message", event => {
        const value = JSON.parse(event.data);
        if (value.id) {
            const callback = pending.get(value.id); pending.delete(value.id);
            if (value.error) callback.reject(new Error(JSON.stringify(value.error))); else callback.resolve(value.result);
        } else if (value.method === "Runtime.exceptionThrown") exceptions.push(value.params);
    });
    await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
    const evaluate = async expression => {
        const value = await rpc("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        assert.equal(value.exceptionDetails, undefined, JSON.stringify(value.exceptionDetails));
        return value.result.value;
    };
    await rpc("Runtime.enable");
    await rpc("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    await rpc("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await rpc("Page.navigate", { url: server.url });
    const doc = "document.getElementById('document').contentDocument";
    const win = "document.getElementById('document').contentWindow";
    const loaded = async count => until(() => evaluate(`document.getElementById('document')?.contentDocument?.body?.dataset.render === '${count}' &&
        !document.getElementById('build').disabled`));
    const command = (selector, label) => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(button => button.textContent === ${JSON.stringify(label)}).click()`);
    const viewMode = mode => evaluate(`(() => {
        const view = document.getElementById('preview-view');
        view.value = '${mode}'; view.dispatchEvent(new Event('change'));
    })()`);
    const applyLocal = () => command("#tracked-change button", "Apply locally");
    const reviewOpen = () => evaluate("document.getElementById('tracked-dialog').open");
    const closeReview = async () => {
        await until(() => evaluate("!document.getElementById('tracked-close').disabled"));
        await evaluate("document.getElementById('tracked-close').click()");
        await until(() => evaluate("!document.getElementById('tracked-dialog').open"));
    };
    await loaded(1);
    assert.equal(await evaluate("document.getElementById('pr-base-diff').disabled"), true, "An unlinked review cannot render a base diff");
    await t.test("automatic mode replaces the one-shot button only while checked", async () => {
        const toggle = "document.getElementById('auto-address')";
        assert.equal(await evaluate(`${toggle}.checked`), false);
        for (const enabled of [true, false]) {
            await evaluate(`${toggle}.click()`);
            await until(() => evaluate(`!${toggle}.disabled && document.getElementById("address-all").hidden === ${enabled}`));
            assert.equal(workspace.review.work.status("Demo").enabled, enabled);
        }
    });
    await t.test("the toolbar keeps its menu compact and the PR status at the right", async () => {
        const layout = () => evaluate(`(() => {
            const menu = document.querySelector('header details');
            menu.open = true;
            const {left, right, width} = menu.querySelector('.toolbar').getBoundingClientRect();
            const pr = document.getElementById('pr-tools').getBoundingClientRect();
            const help = [...document.querySelectorAll('header button, header select, header summary, header input')].every(node => node.title.trim());
            menu.open = false;
            const inset = document.querySelector('header').getBoundingClientRect().right - pr.right;
            return {compact: width <= 240 && left >= 0 && right <= innerWidth,
                prAtRight: Math.abs(inset - 12) < 1, help};
        })()`);
        assert.deepEqual(await layout(), { compact: true, prAtRight: true, help: true });
        await rpc("Emulation.setDeviceMetricsOverride", { width: 540, height: 780, deviceScaleFactor: 1, mobile: false });
        assert.deepEqual(await layout(), { compact: true, prAtRight: true, help: true });
        await rpc("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    });
    await t.test("Back and Forward restore link departure positions and discard a forward branch", async () => {
        const follow = id => evaluate(`(() => {
            const a = ${doc}.createElement("a");
            a.href = "#${id}"; ${doc}.body.append(a); a.click(); a.remove();
        })()`);
        const back = () => evaluate("document.getElementById('reader-back').click()");
        await evaluate(`${win}.scrollTo(0, 1045)`);
        await follow("sec_21");
        assert.equal(await evaluate(`${win}.scrollY`), 21 * 320);
        await evaluate(`${win}.scrollBy(0, 27)`);
        await back();
        assert.equal(await evaluate(`${win}.scrollY`), 1045);
        await evaluate("document.getElementById('reader-forward').click()");
        assert.equal(await evaluate(`${win}.scrollY`), 21 * 320 + 27);
        await back();
        await follow("sec_4");
        assert.equal(await evaluate("document.getElementById('reader-forward').disabled"), true);
        await evaluate(`${win}.scrollTo(0, 0)`);
    });
    await t.test("Find buttons and Enter shortcuts highlight and center matches in both directions", async () => {
        await evaluate("document.getElementById('find-toggle').click()");
        assert.equal(await evaluate("document.activeElement.id"), "find");
        const search = value => evaluate(`(() => {
            const input = document.getElementById('find');
            input.value = ${JSON.stringify(value)};
            input.dispatchEvent(new Event('input'));
        })()`);
        const match = () => evaluate(`(() => {
            const range = ${win}.CSS.highlights.get('review-find')?.values().next().value;
            if (!range) return null;
            const rect = range.getBoundingClientRect();
            return { text: range.toString(), offset: range.startOffset, distance: Math.abs(rect.top + rect.height / 2 - ${win}.innerHeight / 2) };
        })()`);
        const previous = () => evaluate("document.getElementById('find-previous').click()");
        const next = () => evaluate("document.getElementById('find-next').click()");
        const enter = (shiftKey = false) => evaluate(`document.getElementById('find').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, shiftKey: ${shiftKey} }))`);

        await search("PARAGRAPH 13 explains a requirement.");
        await next();
        const formatted = await match();
        assert.equal(formatted?.text, "Paragraph 13 explains a requirement.", "A search matches across the bold text node");
        assert(formatted.distance <= 2, `The exact match should be centered (off by ${formatted.distance}px)`);

        await evaluate(`${doc}.querySelector('#sec_14 p').append(" Token [1] and Token [1].")`);
        try {
            await search("token [1]");
            assert.equal(await enter(), false, "Enter consumes the search key");
            assert.equal((await match()).offset, 1);
            await next();
            const second = await match();
            assert.equal(second.text, "Token [1]");
            assert.equal(second.offset, 15);
            assert(second.distance <= 2, `The next occurrence should be centered (off by ${second.distance}px)`);
            assert.equal(await evaluate("document.getElementById('notice').textContent"), "Match 2 of 2");
            await enter();
            assert.equal((await match()).offset, 1, "The search wraps to the first occurrence");
            assert.equal(await enter(true), false, "Shift+Enter consumes the search key");
            assert.equal((await match()).offset, 15, "Searching backward wraps to the last occurrence");
            await previous();
            const first = await match();
            assert.equal(first.offset, 1);
            assert(first.distance <= 2, `The previous occurrence should be centered (off by ${first.distance}px)`);
            await search("Token [1]");
            await previous();
            assert.equal((await match()).offset, 15, "Starting backward starts at the last occurrence");
            await search("text that is not in this specification");
            await previous();
            assert.equal(await match(), null);
            assert.equal(await evaluate("document.getElementById('notice').textContent"), "No matches.");
        } finally {
            await search("");
            await evaluate(`${doc}.querySelector('#sec_14 p').lastChild.remove(); ${win}.scrollTo(0, 0); window.scrollTo(0, 0)`);
        }
    });
    await t.test("preview links open local example text without leaving the published document", async () => {
        for (const [id, file, text] of [["local-example", "pump.json", '{"name":"<b>Pump</b>"}'],
            ["sibling-example", "actions.jsonld", '{"@id":"urn:demo"}']]) {
            await evaluate(`${doc}.getElementById('${id}').click()`);
            try {
                await until(() => evaluate(`document.getElementById('example-dialog').open && document.getElementById('example-title').textContent === ${JSON.stringify(file)}`));
                assert.equal(await evaluate("document.getElementById('example-text').textContent"), text);
                assert.equal(await evaluate("document.getElementById('example-text').childElementCount"), 0);
                await evaluate("document.getElementById('example-close').click()");
                assert.equal(await evaluate("document.getElementById('example-dialog').open"), false);
            } finally { await evaluate("document.getElementById('example-dialog').close()"); }
        }
        await evaluate(`${doc}.getElementById('unavailable-example').click()`);
        await until(() => evaluate("document.getElementById('notice').textContent.includes('not available in the local publication')"));
        assert.equal(await evaluate(`${doc}.body.dataset.render`), "1");
    });
    await t.test("rule findings are underlined, show the rule title on hover, and clear without applying fixes", async () => {
        const rules = path.join(root, "rules.md"), file = "source/Demo/spec.md", spec = "Demo";
        await writeFile(rules, "### RULE-001: Name the obligation\n\nUse the defined name.\n");
        const ruleCheck = workspace.review.ruleCheck;
        const click = id => evaluate(`document.getElementById('${id}').click()`);
        await evaluate("document.querySelector('[data-tab=rule-check]').click()");
        assert.equal(await evaluate("document.getElementById('rule-check-auto').checked"), false);
        await click("rule-check-auto");
        await click("rule-check-start");
        await until(() => ruleCheck.runs.has(spec));
        const review = ruleCheck.runs.get(spec);
        await until(() => evaluate("document.getElementById('rule-check-status').textContent.includes('By rule')"));
        assert.equal(review.automatic, true);
        const firstToken = review.batch;
        await click("rule-check-pause");
        await until(() => evaluate("!document.getElementById('rule-check-resume').hidden && !document.getElementById('rule-check-resume').disabled"));
        assert.equal(review.state, "paused");
        assert.equal(await evaluate("document.getElementById('rule-check-auto').checked"), false);
        await click("rule-check-resume");
        await until(() => review.state === "running");
        assert.notEqual(review.batch, firstToken);
        assert.equal(review.automatic, false);
        assert.equal(await evaluate("document.getElementById('rule-check-fix').disabled"), true);
        const examples = [
            { file, first: 3, last: 3, rule: "RULE-001", original: "Paragraph 0 explains a requirement.", quote: "requirement",
                replacement: "Paragraph 0 explains an obligation.",
                impact: "Name the obligation.", verification: "Checked the owning clause; the trigger and failure result are unchanged." },
        ];
        while (review.state === "running")
            await ruleCheck.report(fixtureReport(ruleCheck.read(review.id, review.batch), examples));
        const range = `${win}.CSS.highlights.get('rule-violations')`;
        await until(() => evaluate(`${range}?.size === 1`));
        assert.equal(await evaluate(`${range}.values().next().value.toString()`), "requirement");
        const tip = await evaluate(`(() => {
            const range = ${range}.values().next().value;
            const { left, top, width, height } = range.getBoundingClientRect();
            range.startContainer.parentElement.dispatchEvent(new PointerEvent('pointermove',
                { bubbles: true, pointerType: 'mouse', clientX: left + width / 2, clientY: top + height / 2 }));
            const tooltip = document.getElementById('rule-violation-tooltip');
            return tooltip.hidden ? null : tooltip.textContent;
        })()`);
        assert.equal(tip, "RULE-001 · Name the obligation");
        await evaluate("document.querySelector('#rule-findings details').open = true");
        await until(() => evaluate("document.querySelector('#rule-findings details').textContent.includes('Whole publication')"));
        assert.match(await evaluate("document.querySelector('#rule-findings details').textContent"), /By section: Violation/);
        await click("rule-check-fix");
        await until(() => evaluate("document.getElementById('tracked-dialog').open"));
        const [proposal] = workspace.review.snapshot(spec).changes;
        assert.equal(proposal.edits[0].replacement, "Paragraph 0 explains an obligation.");
        await closeReview();
        await evaluate("document.querySelector('[data-tab=rule-check]').click()");
        await click("rule-check-clear");
        await until(() => evaluate(`!${range}`));
        assert.equal(await evaluate("document.getElementById('rule-violation-tooltip').hidden"), true);
        assert.equal(await workspace.source(file), source);
        await workspace.review.decideChange({ id: proposal.id, batchId: proposal.batchId, accept: false });
        await workspace.exclusive(async () => {
            const batches = workspace.state.reviews[spec].batches;
            batches.splice(batches.findIndex(batch => batch.id === proposal.batchId), 1);
            await workspace.save();
        });
        await rm(rules);
        await evaluate("document.querySelector('#tab-rule-check [data-close-drawer]').click()");
        await viewMode("current");
    });
    const panelSize = () => evaluate("document.getElementById('review-panel').getBoundingClientRect().width");
    const readerSize = () => evaluate("document.querySelector('.reader').getBoundingClientRect().width");
    const dragDivider = async delta => {
        const start = await evaluate(`(() => {
            const divider = document.getElementById('panel-divider'), r = divider.getBoundingClientRect();
            divider.addEventListener('pointerdown', event => { divider.dataset.testPointer = event.pointerId; }, { once: true });
            return {x:r.x+r.width/2,y:r.y+100};
        })()`);
        await rpc("Input.dispatchMouseEvent", { type: "mouseMoved", ...start });
        await rpc("Input.dispatchMouseEvent", { type: "mousePressed", ...start, button: "left", buttons: 1, clickCount: 1 });
        await until(() => evaluate("document.body.classList.contains('resizing-panel')"));
        assert.equal(await evaluate("getComputedStyle(document.getElementById('document')).pointerEvents"), "none");
        await evaluate(`window.dispatchEvent(new PointerEvent('pointermove', {
            pointerId: Number(document.getElementById('panel-divider').dataset.testPointer),
            clientX: ${start.x + delta}, clientY: ${start.y}, buttons: 1,
        }))`);
        await rpc("Input.dispatchMouseEvent", { type: "mouseReleased", x: start.x + delta, y: start.y, button: "left", buttons: 0, clickCount: 1 });
        await until(() => evaluate("!document.body.classList.contains('resizing-panel')"));
        assert.equal(await evaluate("getComputedStyle(document.getElementById('document')).pointerEvents"), "auto");
    };
    const dividerKey = async (key, modifiers = 0) => {
        await evaluate("document.getElementById('panel-divider').focus()");
        await rpc("Input.dispatchKeyEvent", { type: "keyDown", key, modifiers });
        await rpc("Input.dispatchKeyEvent", { type: "keyUp", key, modifiers });
    };
    assert.equal(await panelSize(), 390);
    const initialReader = await readerSize();
    await evaluate("document.getElementById('instruction').value='Keep this unsent question'");
    await dragDivider(-300);
    assert.equal(await panelSize(), 690, "Dragging left should widen the editor even when the pointer crosses the preview iframe");
    assert.equal(await readerSize(), initialReader - 300, "The preview must shrink by the same amount");
    assert.equal(await evaluate("document.getElementById('instruction').value"), "Keep this unsent question");
    assert.equal(await evaluate(`${doc}.body.dataset.render`), "1", "Resizing must not reload the preview");
    await dragDivider(100);
    assert.equal(await panelSize(), 590);
    await dividerKey("ArrowLeft");
    assert.equal(await panelSize(), 600);
    await dividerKey("ArrowRight", 8);
    assert.equal(await panelSize(), 550);
    await dividerKey("End");
    assert.equal(await readerSize(), 350, "Maximum editing width must preserve the preview minimum");
    await dividerKey("Home");
    assert.equal(await panelSize(), 320);
    await dragDivider(100);
    assert.equal(await panelSize(), 320, "Dragging must respect the editor minimum");
    await dragDivider(-270);
    assert.equal(await panelSize(), 590);
    assert.equal(await evaluate("document.getElementById('panel-divider').getAttribute('aria-valuenow')"), "590");
    await rpc("Emulation.setDeviceMetricsOverride", { width: 900, height: 1000, deviceScaleFactor: 1, mobile: false });
    await until(async () => (await panelSize()) === await evaluate("document.querySelector('main').clientWidth - 358"));
    assert.equal(await readerSize(), 350);
    await rpc("Emulation.setDeviceMetricsOverride", { width: 800, height: 1000, deviceScaleFactor: 1, mobile: false });
    await until(() => evaluate("getComputedStyle(document.getElementById('panel-divider')).display === 'none'"));
    assert.equal(await panelSize(), await evaluate("document.querySelector('main').clientWidth"), "Narrow windows must retain the stacked layout");
    await rpc("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await until(async () => (await panelSize()) === 590);
    // Simulate host theme mirroring as well as an OS/browser dark preference.
    await evaluate("document.documentElement.dataset.colorMode='dark'; document.documentElement.style.setProperty('--background-color-default','#101010'); document.documentElement.style.setProperty('--text-color-default','#ffffff')");
    const checkLight = async () => {
        const colors = await evaluate(`(() => { const d=${doc}, w=${win}; const css=s=>w.getComputedStyle(d.querySelector(s)); return { scheme:css('html').colorScheme, background:css('body').backgroundColor, text:css('body').color, code:css('pre').backgroundColor, table:css('th').backgroundColor, link:css('a').color, muted:css('.muted').color }; })()`);
        assert.deepEqual(colors, { scheme: "light only", background: "rgb(255, 255, 255)", text: "rgb(23, 25, 28)", code: "rgb(246, 247, 249)", table: "rgb(236, 239, 242)", link: "rgb(11, 95, 165)", muted: "rgb(92, 99, 107)" });
        assert.deepEqual(await evaluate(`['#publisher-insertion', '.figure-image'].map(s => ${win}.getComputedStyle(${doc}.querySelector(s)).backgroundColor)`),
            ["rgb(227, 243, 234)", "rgba(0, 0, 0, 0)"]);
        assert.equal(await evaluate("getComputedStyle(document.body).backgroundColor"), "rgb(255, 255, 255)", "The unchecked checkbox keeps the canvas light");
    };
    const checkDark = async () => {
        const colors = await evaluate(`(() => {
            const css = s => ${win}.getComputedStyle(${doc}.querySelector(s));
            return [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.getElementById('find')).color,
                css('html').colorScheme, css('body').backgroundColor, css('body').color,
                css('pre').backgroundColor, css('th').backgroundColor, css('a').color,
                css('#publisher-insertion').backgroundColor, css('.figure-image').backgroundColor];
        })()`);
        assert.deepEqual(colors, ["rgb(13, 17, 23)", "rgb(230, 237, 243)", "dark only", "rgb(20, 23, 27)", "rgb(230, 232, 235)",
            "rgb(28, 31, 35)", "rgb(36, 40, 45)", "rgb(108, 178, 240)", "rgb(20, 41, 30)", "rgb(255, 255, 255)"]);
    };
    const toggleTheme = async () => {
        await evaluate("document.getElementById('dark-mode').click()");
        await until(() => evaluate("!document.getElementById('dark-mode').disabled"));
    };
    assert.equal(await evaluate("document.getElementById('dark-mode').checked"), false);
    await checkLight();
    await rpc("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
    await toggleTheme();
    await checkDark();
    assert.equal(await evaluate(`${doc}.body.dataset.render`), "1", "Changing the theme must not reload the preview");
    await toggleTheme();
    await rpc("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    await checkLight();
    await evaluate(`(() => {
        const doc = ${doc}, text = doc.querySelector('#sec_0 p').firstChild;
        const range = doc.createRange(); range.setStart(text, 0); range.setEnd(text, 11);
        const selection = ${win}.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        doc.dispatchEvent(new Event('selectionchange'));
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', ctrlKey: true, altKey: true, bubbles: true }));
    })()`);
    assert.equal(await evaluate("document.activeElement.id"), "comment-body");
    assert.equal(await evaluate("document.getElementById('tab-edit').hidden"), true);
    await evaluate(`(() => {
        const input = document.getElementById('comment-body');
        input.value = 'Can we clarify this example?';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    })()`);
    await until(() => evaluate("document.getElementById('comments').innerText.includes('Can we clarify this example?')"));
    assert.equal(await evaluate("document.getElementById('pr-panel').open"), false, "Saving the first comment does not interrupt the reviewer");
    assert.match(await evaluate("document.getElementById('notice').textContent"), /No PR linked/);
    assert.equal(await evaluate(`${win}.CSS.highlights.get('review-selection').size`), 1);
    assert.equal(workspace.state.reviews.Demo.drafts[0].anchor.quote, "Paragraph 0");
    await evaluate("document.getElementById('pr-tools').click()");
    assert.deepEqual(await evaluate("[document.getElementById('pr-tools').textContent, document.getElementById('pr-panel').matches(':modal'), document.activeElement.id]"),
        ["No PR linked", true, "close-pr"]);
    for (const type of ["keyDown", "keyUp"])
        await rpc("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await until(() => evaluate("!document.getElementById('pr-panel').open"));
    assert.equal(await evaluate("document.activeElement.id"), "pr-tools");
    const clickPoint = () => evaluate(`(async () => {
        const doc = ${doc}, range = doc.createRange(), paragraph = doc.querySelector('#sec_8 p');
        paragraph.scrollIntoView({block:'center', behavior:'instant'});
        await new Promise(resolve => ${win}.requestAnimationFrame(() => ${win}.requestAnimationFrame(resolve)));
        range.selectNodeContents(paragraph);
        const selection = ${win}.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        doc.dispatchEvent(new Event('selectionchange'));
        const frame = document.getElementById('document'), outer = frame.getBoundingClientRect(), rect = range.getClientRects()[0];
        return {x:outer.left + frame.clientLeft + rect.left + rect.width / 2, y:outer.top + frame.clientTop + rect.top + rect.height / 2};
    })()`);
    const rightClick = async () => {
        const point = await clickPoint();
        await rpc("Input.dispatchMouseEvent", { type: "mousePressed", button: "right", buttons: 2, clickCount: 1, ...point });
        await rpc("Input.dispatchMouseEvent", { type: "mouseReleased", button: "right", buttons: 0, clickCount: 1, ...point });
    };
    await rightClick();
    await until(() => evaluate("document.activeElement.id === 'context-comment'"));
    await rpc("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
    assert.equal(await evaluate("document.getElementById('selection-menu').hidden"), true);
    await rightClick();
    await until(() => evaluate("!document.getElementById('selection-menu').hidden"));
    await evaluate(`${win}.getSelection().removeAllRanges(); document.getElementById('context-comment').click()`);
    assert.equal(await evaluate("document.activeElement.id"), "comment-body");
    assert.equal(await evaluate("document.getElementById('comment-quote').textContent"), "Paragraph 8 explains a requirement.");
    await evaluate("document.getElementById('comment-body').value = 'Second comment without waiting'; document.getElementById('save-comment').click()");
    await until(() => evaluate("document.getElementById('comments').innerText.includes('Second comment without waiting')"));
    assert.equal(await evaluate("document.getElementById('pr-panel').open"), false, "Later comments do not reopen the PR dialog");
    assert.equal(workspace.state.requests.length, 0, "Draft comments dispatch no agent work");
    const firstDraft = workspace.state.reviews.Demo.drafts[0];
    await evaluate(`document.getElementById(${JSON.stringify(`thread-local:${firstDraft.id}`)}).querySelector('.rule-mark input').click()`);
    await until(() => evaluate("document.getElementById('comments').innerText.includes('New repository rule requested')"));
    assert.equal(workspace.state.requests.length, 0, "Marking a rule waits for the batch");
    await evaluate(`${win}.scrollTo(0, 0); [...document.querySelectorAll('#comments .thread .body')].find(p => p.textContent === 'Second comment without waiting').click()`);
    const jumped = await evaluate(`(() => {
        const frame = document.getElementById('document'), active = document.querySelector('#comments .thread.current');
        const range = ${win}.CSS.highlights.get('review-selection').values().next().value;
        const box = range.getClientRects()[0];
        return {selected:active.querySelector('.body').textContent, quote:range.toString(), offset:Math.abs(box.top + box.height / 2 - frame.clientHeight / 2)};
    })()`);
    assert.equal(jumped.selected, "Second comment without waiting");
    assert.equal(jumped.quote, "Paragraph 8 explains a requirement.");
    assert(jumped.offset <= 2, "The selected text, not just its section, should be centered in the reader");
    const tool = command => evaluate(`(() => {
        const menu = document.querySelector('.overflow'); menu.open = true;
        const button = menu.querySelector('${command}'); button.focus(); button.click();
        return [menu.open, document.activeElement === menu.querySelector('summary')];
    })()`);
    assert.deepEqual(await tool("[data-tab=help]"), [false, true], "Opening Help closes More tools and restores focus");
    assert.equal(await evaluate("document.getElementById('tab-help').hidden"), false);
    assert.match(await evaluate("document.querySelector('#tab-help').textContent"), /!rule RULE-001/);
    await evaluate("document.querySelectorAll('#tab-help details').forEach(d=>d.open=true)");
    for (const name of ["Stage manual draft", "Ask follow-up", "Request change from answer", "stage local drafts", "Publish source edits...", "Open in separate session", "Publisher diagnostics"]) {
        assert(await evaluate(`document.getElementById('tab-help').innerText.toLowerCase().includes(${JSON.stringify(name.toLowerCase())})`), `Missing help for ${name}`);
    }
    await evaluate(`${win}.scrollTo(0, 6500)`);
    await sleep(80);
    const before = await evaluate(`${win}.scrollY`);
    assert(before > 6000);
    await toggleTheme();
    assert.equal(await evaluate("document.getElementById('build').closest('details')"), null);
    await evaluate("document.getElementById('build').click()");
    await loaded(2);
    assert.equal(await panelSize(), 590, "Tab switches and rebuilds must retain the chosen split");
    await checkDark();
    await toggleTheme();
    await checkLight();
    await sleep(100);
    assert(Math.abs((await evaluate(`${win}.scrollY`)) - before) <= 2, `Build preview reset scroll: before=${before}, after=${await evaluate(`${win}.scrollY`)}`);
    await evaluate(`${doc}.querySelector('#sec_20 a.src').click()`);
    await until(() => evaluate("!document.getElementById('manual').disabled"));
    await evaluate("document.getElementById('source').value = document.getElementById('source').value.replace('explains', 'clarifies'); document.getElementById('manual').click()");
    await until(() => evaluate("document.getElementById('tracked-dialog').open"));
    assert(Math.abs((await evaluate(`${win}.scrollY`)) - before) <= 2, "Staging reset the reader position");
    await applyLocal();
    await loaded(3);
    await closeReview();
    await sleep(100);
    assert(Math.abs((await evaluate(`${win}.scrollY`)) - before) <= 2, "Accepting the draft reset the reader position");
    assert.match(await workspace.source("source/Demo/spec.md"), /Paragraph 20 clarifies/);
    const beforeInsert = await evaluate(`${doc}.getElementById('sec_20').getBoundingClientRect().top`);
    await writeFile(path.join(root, "source", "Demo", "spec.md"), `## Inserted section {#new-section}\n\nNew prose above the current reading position.\n\n${await workspace.source("source/Demo/spec.md")}`);
    await evaluate("document.getElementById('build').click()");
    await loaded(4); await sleep(80);
    assert(Math.abs((await evaluate(`${doc}.getElementById('sec_21').getBoundingClientRect().top`)) - beforeInsert) <= 2, "Renumbering or inserted content moved the current section");
    const retained = await evaluate(`${win}.scrollY`);
    failBuild = true;
    await evaluate("document.getElementById('build').click()");
    await until(() => evaluate("document.getElementById('notice').textContent.includes('Deliberate publisher failure')"));
    assert.equal(await evaluate(`${win}.scrollY`), retained, "Failed build moved the reader");
    await evaluate("document.querySelector('[data-tab=help]').click()");
    assert.equal(await evaluate("document.getElementById('tab-help').hidden"), false, "Help should remain available after build failure");
    await evaluate("document.querySelector('[data-tab=drafts]').click()");
    failBuild = false;
    await evaluate("document.getElementById('build').click()");
    await loaded(5);
    assert(Math.abs((await evaluate(`${win}.scrollY`)) - retained) <= 2);
    await evaluate(`${doc}.querySelector('#sec_21 a.src').click()`);
    await until(() => evaluate("!document.getElementById('ask').disabled"));
    await evaluate("document.getElementById('instruction').value='What is this?'; document.getElementById('ask').click()");
    await until(() => workspace.state.requests.some(item => item.kind === "question"));
    const question = workspace.state.requests.find(item => item.kind === "question");
    assert.equal(question.kind, "question");
    const beforeQuestion = await workspace.source("source/Demo/spec.md");
    await workspace.report({ requestId: question.id, message: "This section explains a requirement." });
    const thread = `document.getElementById('thread-local:${question.id}')`;
    await until(() => evaluate(`${thread}?.textContent.includes('This section explains a requirement.')`));
    assert.equal(await evaluate("document.getElementById('drafts').textContent.includes('This section explains a requirement.')"), false);
    assert.equal(await workspace.source("source/Demo/spec.md"), beforeQuestion);
    await evaluate(`${thread}.querySelector('[data-question-input]').value='Explain why.'; [...${thread}.querySelectorAll('button')].find(b=>b.textContent==='Ask follow-up').click()`);
    await until(() => workspace.state.requests.some(item => item.parentId === question.id));
    const followup = workspace.state.requests.find(item => item.parentId === question.id);
    assert.equal(followup.discussion[0].answer, "This section explains a requirement.");
    await workspace.report({ requestId: followup.id, message: "It supports interoperability." });
    await until(() => evaluate(`${thread}?.textContent.includes('It supports interoperability.')`));
    await evaluate(`(() => {
        const answer = ${thread}.querySelector('[data-question-input="${followup.id}"]');
        answer.value = 'Make the wording clearer based on this answer.';
        [...answer.closest('article').querySelectorAll('button')].find(b => b.textContent === 'Request change from answer').click();
    })()`);
    await until(() => workspace.state.requests.some(item => item.questionId === followup.id));
    const edit = workspace.state.requests.find(item => item.questionId === followup.id);
    assert.equal(edit.discussion.length, 2);
    assert.equal(edit.file, question.file);
    assert.equal(await workspace.source("source/Demo/spec.md"), beforeQuestion, "Requesting a change must not write before acceptance");
    await workspace.propose({ requestId: edit.id, replacement: edit.original.replace("clarifies", "states"), explanation: "Clearer wording." });
    await until(() => evaluate(`${thread}?.textContent.includes('Clearer wording.')`));
    await evaluate(`[...${thread}.querySelectorAll('button')].find(b=>b.textContent==='Review change').click()`);
    await applyLocal();
    await loaded(6);
    await closeReview();
    assert.match(await workspace.source("source/Demo/spec.md"), /Paragraph 20 states/);
    assert(Math.abs((await evaluate(`${win}.scrollY`)) - retained) <= 2, "Question-driven edit reset reading position");
    assert.equal((await tool("#undo"))[0], false, "Undo closes More tools before confirmation");
    await until(() => evaluate("document.getElementById('confirm-dialog').open"));
    await evaluate("document.getElementById('confirm-yes').click()");
    await loaded(7);
    await checkLight();
    assert.equal(await workspace.source("source/Demo/spec.md"), beforeQuestion);
    assert(Math.abs((await evaluate(`${win}.scrollY`)) - retained) <= 2, "Undo reset reading position");
    await t.test("unlinked batch work appears on its originating comment and applies from that comment", async () => {
        const draft = await workspace.review.saveDraft({ spec: "Demo", element: "sec_4", quote: "Paragraph 3",
            fingerprint: workspace.previews.get("Demo").fingerprint, body: "Clarify the local example" });
        const other = await workspace.review.saveDraft({ spec: "Demo", element: "sec_6", quote: "Paragraph 5",
            fingerprint: workspace.previews.get("Demo").fingerprint, body: "A separate discussion" });
        const record = workspace.state.reviews.Demo;
        const clickBatch = label => evaluate(`[...document.querySelectorAll('#batches button')].find(button => button.textContent === ${JSON.stringify(label)}).click()`);
        const confirm = async () => { await until(() => evaluate("document.getElementById('confirm-dialog').open")); await evaluate("document.getElementById('confirm-yes').click()"); };
        await evaluate("document.getElementById('list-view').click()");
        await until(() => evaluate("document.getElementById('comments').textContent.includes('Clarify the local example')"));
        assert.equal(await evaluate("document.getElementById('address-all').hidden || document.getElementById('address-selected').hidden"), false);
        assert.equal(await evaluate("document.getElementById('address-selected').disabled"), true);
        await evaluate("document.getElementById('address-all').click()");
        await confirm();
        await until(() => evaluate("document.getElementById('tab-drafts').hidden && document.getElementById('batches').textContent.includes('Address local drafts')"));
        assert.equal(record.batches[0].items.length, 4);
        await clickBatch("Cancel batch");
        await until(() => record.batches[0].state === "cancelled");
        await evaluate(`document.getElementById('thread-local:${draft.id}').querySelector('input[type=checkbox]').click()`);
        assert.equal(await evaluate("document.getElementById('address-selected').disabled"), false);
        await evaluate("document.getElementById('address-selected').click()");
        await confirm();
        await until(() => record.batches.length === 2);
        const job = await workspace.review.readBatch(record.batches[1].id);
        assert.deepEqual(job.items.map(item => item.key), [`local:${draft.id}`]);
        await workspace.review.reportBatch({ batchId: job.id, attempt: job.attempt, itemId: job.items[0].itemId,
            outcome: "edit", replacement: "Example 3\nMore detail.", body: "Clarified the local example." });
        const draftThread = `document.getElementById('thread-local:${draft.id}')`;
        await until(() => evaluate(`${draftThread}.textContent.includes('Clarified the local example.')`));
        assert.equal(await evaluate("document.querySelectorAll('#comments .batch-item .body').length"), 1);
        assert.equal(await evaluate("document.getElementById('tab-drafts').textContent.includes('Clarified the local example.')"), false);
        assert.equal(await workspace.source("source/Demo/spec.md"), beforeQuestion);
        await evaluate(`[...${draftThread}.querySelectorAll('button')].find(button => button.textContent === 'Review change').click()`);
        await applyLocal();
        await loaded(8);
        await closeReview();
        assert.equal(await workspace.source("source/Demo/spec.md"), beforeQuestion.replace("Paragraph 3 explains", "Example 3\nMore detail. explains"));
        const otherThread = `document.getElementById('thread-local:${other.id}')`;
        assert.equal(await evaluate(`${otherThread}.querySelector('.thread-jump').disabled`), false);
        await evaluate(`${otherThread}.querySelector('.thread-jump').click()`);
        assert.equal(await evaluate(`${win}.CSS.highlights.get('review-selection').values().next().value.toString()`), "Paragraph 5");
        assert.deepEqual(await evaluate(`(() => {
            const button = ${draftThread}.querySelector('.thread-jump');
            return [button.disabled, button.getAttribute('aria-label'), button.parentElement.title];
        })()`), [false, "Show in document", ""]);
        assert.deepEqual(await evaluate("[...document.querySelectorAll('button')].filter(button => !button.title.trim()).map(button => button.textContent)"), []);
        assert.equal(record.pr, null);
        assert.equal(await evaluate("document.getElementById('batches').textContent.includes('Review prepared replies')"), false);
    });
    await t.test("comments follow document order and larger edits wait for separate approval", async () => {
        const spec = "Demo", file = "source/Demo/spec.md", desk = workspace.review;
        const guide = "docs/guide.md", guideText = "See [Section 8](../source/Demo/spec.md#section-8).\n";
        await mkdir(path.join(root, "docs"));
        await writeFile(path.join(root, guide), guideText);
        const command = workspace.command;
        workspace.command = async (program, args) => program === "git" && args[0] === "--literal-pathspecs" && args.at(-1) === guide
            ? `100644 ${"a".repeat(40)} 0\t${guide}\0` : command(program, args);
        const save = (element, quote, body) => desk.saveDraft({ spec, element, quote, body, fingerprint: workspace.previews.get(spec).fingerprint });
        const unplaced = await save("", "", "Unplaced note");
        const later = await save("sec_5", "explains", "Later in the same paragraph");
        const earlier = await save("sec_5", "Paragraph 4", "Earlier in the same paragraph");
        const first = await save("sec_2", "Paragraph 1", "Earlier paragraph");
        const card = item => `document.getElementById('thread-local:${item.id}')`;
        await evaluate("document.getElementById('list-view').click()");
        await until(() => evaluate(`!!${card(first)}`));
        const ids = await evaluate("[...document.querySelectorAll('#comments .thread')].map(card => card.id)");
        const positions = [first, earlier, later, unplaced].map(item => ids.indexOf(`thread-local:${item.id}`));
        assert(positions.every(index => index >= 0));
        assert.deepEqual(positions, positions.toSorted((a, b) => a - b));
        assert.equal(await evaluate("document.getElementById('batches') === document.getElementById('comments').parentElement.lastElementChild"), true);

        const { id } = await desk.startBatch({ spec, keys: [`local:${first.id}`, `local:${later.id}`] }, "panel");
        const job = await desk.readBatch(id);
        const ordinary = job.items.find(item => item.key === `local:${first.id}`);
        const wider = job.items.find(item => item.key === `local:${later.id}`);
        const report = (itemId, outcome, fields) => desk.reportBatch({ batchId: id, attempt: job.attempt, itemId, outcome, body: "Reviewed the change.", ...fields });
        await report(ordinary.itemId, "edit", { replacement: "Example 1" });
        await report(wider.itemId, "expanded", { edits: [
            { file, before: "## Section 8", after: "## Scope overview" },
            { file: guide, before: "#section-8", after: "#scope-overview", relatedReason: "Keep the implementer guide link working." },
        ] });
        const reviewItem = item => evaluate(`[...${card(item)}.querySelectorAll('button')].find(button => button.textContent === 'Review change').click()`);
        await until(() => evaluate(`${card(later)}?.textContent.includes('Review change')`));
        await reviewItem(later);
        assert.equal(await evaluate("[...document.querySelectorAll('#tracked-change button')].find(button => button.textContent === 'Apply locally').disabled"), true);
        await closeReview();
        await reviewItem(first);
        await applyLocal();
        await until(() => evaluate("document.getElementById('tracked-position').textContent === '1 of 1' && !document.getElementById('tracked-close').disabled"));
        assert.equal(await reviewOpen(), true);
        assert.equal(await evaluate(`${doc}.body.dataset.render`), "8", "An open review must not rebuild the preview");
        assert.match(await workspace.source(file), /Example 1 explains/);
        await closeReview();
        await loaded(9);
        assert.match(await workspace.source(file), /## Section 8/);
        await reviewItem(later);
        assert.deepEqual(await evaluate("[...document.querySelectorAll('#tracked-change h3')].map(node => node.textContent)"), [file, guide]);
        const details = await evaluate(`(() => {
            const panel = document.getElementById('tracked-change');
            return panel.textContent + [...panel.querySelectorAll('textarea')].map(input => input.value).join('\\n');
        })()`);
        for (const text of ["## Section 8", "## Scope overview", "#section-8", "#scope-overview", "Keep the implementer guide link working."])
            assert(details.includes(text));
        await closeReview();
        assert.match(await workspace.source(file), /## Section 8/);
        assert.equal(await readFile(path.join(root, guide), "utf8"), guideText);
        await reviewItem(later);
        await applyLocal();
        await loaded(10);
        await closeReview();
        assert.match(await workspace.source(file), /## Scope overview/);
        assert.equal(await readFile(path.join(root, guide), "utf8"), guideText.replace("#section-8", "#scope-overview"));
    });
    const threadAction = (key, action) => evaluate(`(() => {
        const card = document.getElementById(${JSON.stringify(`thread-${key}`)});
        const control = [...card.querySelectorAll('.thread-meta button')].find(button => button.textContent === ${JSON.stringify(action)});
        control.click();
    })()`);
    const collapsed = key => evaluate(`document.getElementById(${JSON.stringify(`thread-${key}`)})?.querySelector('.thread-content').hidden`);
    await t.test("local comments collapse to a one-line bar, resolve closed, and unresolve open", async () => {
        const spec = "Demo", body = "A long first line of commentary that should fit in the compact thread bar. ".repeat(4) + "\nPrivate follow-up detail.";
        const draft = await workspace.review.saveDraft({ spec, body, element: "sec_7", quote: "Paragraph 6",
            fingerprint: workspace.previews.get(spec).fingerprint });
        const key = `local:${draft.id}`, card = `document.getElementById('thread-${key}')`;
        await until(() => evaluate(`!!${card}`));
        assert.deepEqual(await evaluate(`[...${card}.querySelectorAll('.thread-actions button')].map(button => button.getAttribute('aria-label') ?? button.textContent)`), ["Show in document", "Reply", "Resolve"]);
        await evaluate(`${card}.querySelector('.thread-toggle').click()`);
        assert.equal(await collapsed(key), true);
        assert.equal(await evaluate(`${card}.querySelector('.thread-jump').getBoundingClientRect().width > 0`), true, "Collapsed comments retain the jump control");
        assert.deepEqual(await evaluate(`(() => {
            const toggle = ${card}.querySelector('.thread-toggle'), summary = ${card}.querySelector('.thread-summary');
            return [toggle.getAttribute('aria-expanded'), getComputedStyle(summary).whiteSpace, getComputedStyle(summary).textOverflow,
                summary.scrollWidth > summary.clientWidth, ${card}.innerText.includes('Private follow-up detail.')];
        })()`), ["false", "nowrap", "ellipsis", true, false]);
        await evaluate("document.getElementById('context-view').click()");
        await evaluate("document.getElementById('list-view').click()");
        assert.equal(await collapsed(key), true, "Changing views should retain the collapse choice");
        await evaluate(`${card}.querySelector('.thread-summary').click()`);
        assert.equal(await collapsed(key), false);
        await evaluate(`${card}.querySelector('.thread-toggle').click()`);
        await threadAction(key, "Reply");
        assert.equal(await collapsed(key), false);
        assert.deepEqual(await evaluate(`[
            document.activeElement === ${card}.querySelector('textarea[aria-label="Reply to You"]'),
            document.activeElement?.tagName, document.activeElement?.getAttribute('aria-label')
        ]`), [true, "TEXTAREA", "Reply to You"]);
        await threadAction(key, "Resolve");
        await until(() => collapsed(key));
        assert.equal(workspace.state.reviews[spec].drafts.find(item => item.id === draft.id).resolved, true);
        assert.equal(workspace.state.reviews[spec].pr, null);
        await evaluate("document.getElementById('context-view').click()");
        assert.equal(await collapsed(key), true);
        await threadAction(key, "Unresolve");
        await until(async () => await collapsed(key) === false);
        assert.equal(workspace.state.reviews[spec].drafts.find(item => item.id === draft.id).resolved, false);
    });

    await t.test("linked thread resolution confirms and mutates GitHub before changing visibility", async () => {
        const spec = "Demo", key = "github:visible", card = `document.getElementById('thread-${key}')`;
        const desk = workspace.review;
        const pr = { repo: "owner/repo", number: 9, id: "PR9", head: "synthetic-head", baseHead: "a".repeat(40), base: "main",
            state: "open", url: "https://github.com/owner/repo/pull/9", title: "Test review" };
        const remote = { id: "visible", rootId: 7, body: "A linked review comment.", replies: [], author: "Reviewer",
            resolved: false, canResolve: true, canUnresolve: true };
        const readOnly = { ...remote, id: "read-only", rootId: 8, canResolve: false, canUnresolve: false };
        const writes = [], lookups = [];
        let allThreadReads = 0;
        let refuse = true;
        desk.github.pull = async () => ({ ...pr });
        desk.github.threads = async () => { allThreadReads++; return structuredClone([remote, readOnly]); };
        desk.github.discussion = async link => ({ pr: link, threads: await desk.github.threads(), conversation: [], reviews: [] });
        workspace.api = async (endpoint, { query, variables }) => {
            assert.equal(endpoint, "graphql");
            const verb = query.match(/\b(resolveReviewThread|unresolveReviewThread)\(/)?.[1];
            const threadState = () => ({ id: remote.id, isResolved: remote.resolved, viewerCanResolve: !remote.resolved, viewerCanUnresolve: remote.resolved });
            if (!verb) {
                assert.match(query, /on PullRequestReviewThread/);
                lookups.push(variables.id);
                return { data: { node: { ...threadState(), pullRequest: { id: pr.id }, comments: { nodes: [{ pullRequestReview: { state: "COMMENTED" } }] } } } };
            }
            writes.push([verb, variables.id]);
            if (refuse) return { errors: [{ message: "Resolution denied in fixture." }] };
            remote.resolved = verb === "resolveReviewThread";
            return { data: { [verb]: { thread: threadState() } } };
        };
        await desk.link(spec); await desk.refresh(spec);
        await evaluate("document.getElementById('list-view').click()");
        await until(() => evaluate(`!!${card}`));
        assert.deepEqual(await evaluate(`[...${card}.querySelectorAll('.thread-actions button')].map(button => button.getAttribute('aria-label') ?? button.textContent)`), ["Show in document", "Reply", "Resolve"]);
        assert.equal(await evaluate(`[...document.getElementById('thread-github:read-only').querySelectorAll('.thread-actions button')].some(button => button.textContent === 'Resolve')`), false);
        const confirm = async accept => {
            await until(() => evaluate("document.getElementById('confirm-dialog').open"));
            await evaluate(`document.getElementById('confirm-${accept ? "yes" : "cancel"}').click()`);
        };
        assert.equal(await evaluate("document.getElementById('pr-tools').textContent"), "PR #9");
        await evaluate("document.getElementById('pr-tools').click(); document.getElementById('publish').click()");
        await until(() => evaluate("document.getElementById('confirm-dialog').matches(':modal')"));
        await confirm(false);
        assert.equal(await evaluate("document.getElementById('pr-panel').matches(':modal')"), true,
            "Cancelling publish leaves the PR dialog open without starting an operation");
        await evaluate("document.getElementById('close-pr').click()");
        await threadAction(key, "Resolve"); await confirm(false);
        assert.deepEqual(writes, []);
        await threadAction(key, "Resolve"); await confirm(true);
        await until(() => evaluate("document.getElementById('notice').textContent.includes('Resolution denied in fixture.')"));
        assert.equal(await collapsed(key), false);
        assert.equal(remote.resolved, false);
        refuse = false;
        const discussion = desk.github.discussion;
        const hold = Promise.withResolvers();
        let fullRefreshes = 0;
        desk.github.discussion = async link => {
            fullRefreshes++;
            await hold.promise;
            return discussion(link);
        };
        try {
            const started = performance.now();
            await threadAction(key, "Resolve"); await confirm(true);
            await until(() => collapsed(key), 1500);
            t.diagnostic(`Resolve click to collapse with mocked GitHub: ${Math.round(performance.now() - started)} ms`);
            assert.equal(remote.resolved, true);
            await threadAction(key, "Unresolve"); await confirm(true);
            await until(async () => await collapsed(key) === false, 1500);
            assert.equal(remote.resolved, false);
            assert.deepEqual(writes, [["resolveReviewThread", "visible"], ["resolveReviewThread", "visible"], ["unresolveReviewThread", "visible"]]);
            assert.deepEqual(lookups, ["visible", "visible", "visible"]);
            assert.equal(fullRefreshes, 0, "Resolving one thread must not fetch the complete PR discussion");
            assert.equal(allThreadReads, 1, "Only the initial review refresh may list every thread");
        } finally {
            desk.github.discussion = discussion;
            hold.resolve();
        }
    });
    await t.test("both sides of the PR redline accept comments but not source edits", async () => {
        const file = "source/Demo/spec.md", content = await workspace.source(file);
        const base = "a".repeat(40), command = workspace.command;
        const calls = [];
        workspace.command = async (program, args) => {
            if (program === "git" && args[0] === "cat-file") {
                calls.push(args.at(-1));
                return "";
            }
            if (program === "dotnet" && args[1] === "build") {
                assert.equal(await workspace.source(file), content);
                const output = args[args.indexOf("--out") + 1];
                await mkdir(output);
                await writeFile(path.join(output, "OPC-demo.xml"), "<standard/>");
                return "Built comparison input.";
            }
            if (program === "dotnet" && args[1] === "publish") {
                assert.equal(args[args.indexOf("--baseline-tag") + 1], base);
                assert(args.includes("--diff") && args.includes("--no-source-links"));
                const output = path.join(args[args.indexOf("--out") + 1], "Demo");
                await mkdir(output, { recursive: true });
                await writeFile(path.join(output, "diff.html"), '<html><head></head><body><p><del>old</del><ins>new</ins></p><a href="#target">next</a><div style="height:1500px"></div><p id="target">end</p></body></html>');
                return "Rendered PR base redline.";
            }
            return command(program, args);
        };
        const toggle = "document.getElementById('pr-base-diff')";
        try {
            await until(() => evaluate(`!${toggle}.disabled`));
            await viewMode("base");
            const redline = "document.getElementById('pr-base-document')";
            await until(() => evaluate(`${redline}.contentDocument?.querySelector('ins')?.textContent === 'new'`));
            assert.deepEqual(await evaluate(`['del','ins'].map(tag => ${redline}.contentDocument.querySelector(tag).textContent)`), ["old", "new"]);
            assert.equal(await evaluate("document.getElementById('document').hidden"), true);
            assert.equal(await evaluate(`${doc}.body.dataset.render`), "10");
            assert.deepEqual(calls, [`${base}^{commit}`, `${base}:artifacts/OPC-demo.xml`]);
            const url = await evaluate(`${redline}.src`);
            assert.equal((await fetch(new URL("index.html", url))).status, 400, "Only the redline HTML is exposed from this output");
            assert.equal((await fetch(url.replace(/\/base-diff\/[^/]+\//, "/base-diff/unknown/"))).status, 400);
            assert.match((await fetch(url)).headers.get("content-security-policy"), /script-src 'none'/);
            const drafts = workspace.review.record("Demo").drafts;
            for (const [tag, side] of [["del", "deleted"], ["ins", "added"], ["p", "mixed"]]) {
                const count = drafts.length;
                await evaluate(`(() => {
                    const doc = ${redline}.contentDocument, el = doc.querySelector('${tag}');
                    const range = doc.createRange(); range.selectNodeContents(el);
                    const selection = doc.getSelection(); selection.removeAllRanges(); selection.addRange(range);
                    el.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true}));
                })()`);
                assert.equal(await evaluate("document.getElementById('context-inline-edit').disabled && document.getElementById('edit-selection').disabled"), true);
                await evaluate(`document.getElementById('context-comment').click();
                    document.getElementById('comment-body').value = 'Review ${side}';
                    document.getElementById('save-comment').click()`);
                await until(() => drafts.length === count + 1);
                await until(() => evaluate("document.getElementById('comment-composer').hidden"));
                assert.deepEqual([drafts.at(-1).anchor.base, drafts.at(-1).anchor.side], [base, side]);
                if (side !== "added") assert.equal(drafts.at(-1).anchor.start, undefined);
            }
            await until(() => evaluate("document.querySelectorAll('#comment-margin button').length === 3"));
            await evaluate(`${redline}.contentDocument.querySelector("a").click()`);
            assert(await evaluate(`${redline}.contentWindow.scrollY > 0`));
            await evaluate("document.getElementById('reader-back').click()");
            assert.equal(await evaluate(`${redline}.contentWindow.scrollY`), 0);
            await viewMode("current");
            assert.equal(await evaluate("document.getElementById('document').hidden"), false);
            assert.equal(await evaluate(`${doc}.body.dataset.render`), "10", "Returning does not rebuild the editable preview");
            assert.equal(await workspace.source(file), content);
        } finally { workspace.command = command; }
    });
    await t.test("tracked changes render additions and deletions and accept or reject one suggestion at a time", async () => {
        const spec = "Demo", file = "source/Demo/spec.md", desk = workspace.review;
        const { fingerprint } = await desk.changeContext(spec);
        const stage = (before, after) => desk.stageChange({ spec, fingerprint, explanation: "Review this wording.", edits: [{ file, before, after }] });
        const first = await stage("Paragraph 11 explains a requirement.", "Paragraph 11 states an obligation.");
        const second = await stage("Paragraph 12 explains a requirement.", "Paragraph 12 clarifies the rule.");
        const third = await stage("Paragraph 15 explains a requirement.", "Paragraph 15 explains the scope.");
        const block = id => `${doc}.querySelector('[data-change-id="${id}"]')`;
        await viewMode("tracked");
        await until(() => evaluate(`!!${block(first.id)} && !!${block(second.id)}`));
        assert.deepEqual(await evaluate(`[${block(first.id)}.querySelector('del').textContent, ${block(first.id)}.querySelector('ins').textContent]`),
            ["explains a requirement", "states an obligation"]);
        await evaluate("document.getElementById('review-changes').click()");
        const proposed = "document.querySelector('#tracked-change textarea')";
        const revised = "Paragraph 11 states an obligation more precisely.";
        const type = text => evaluate(`${proposed}.value = ${JSON.stringify(text)}; ${proposed}.dispatchEvent(new Event('input'))`);
        const layout = () => evaluate(`(() => {
            const input = ${proposed}, dialog = document.getElementById('tracked-dialog');
            const row = input.closest('.proposal-columns'), [current, proposal] = row.children;
            return { sideBySide: current.offsetTop === proposal.offsetTop, grows: input.clientHeight > 80,
                fits: input.scrollHeight <= input.clientHeight && input.scrollWidth <= input.clientWidth &&
                    dialog.scrollWidth <= dialog.clientWidth };
        })()`);
        await type("A long proposal with spaces and a long identifier. ".repeat(24) + "Identifier".repeat(60));
        assert.deepEqual(await layout(), { sideBySide: true, grows: true, fits: true });
        await rpc("Emulation.setDeviceMetricsOverride", { width: 540, height: 780, deviceScaleFactor: 1, mobile: false });
        assert.deepEqual(await layout(), { sideBySide: false, grows: true, fits: true });
        await rpc("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
        await type(revised);
        await evaluate("document.getElementById('tracked-next').click()");
        assert.equal(await evaluate("document.getElementById('tracked-position').textContent"), "2 of 3");
        await closeReview();
        await evaluate(`${block(second.id)}.querySelector('del').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true}))`);
        assert.equal(await evaluate("document.getElementById('tracked-menu').hidden"), false);
        await evaluate("document.getElementById('tracked-open').click()");
        await command("#tracked-change button", "Reject proposal");
        await until(() => evaluate(`!${block(second.id)} && !document.getElementById('tracked-prev').disabled`));
        assert.match(await workspace.source(file), /Paragraph 12 explains a requirement/);
        await evaluate("document.getElementById('tracked-prev').click()");
        await until(() => evaluate(`${proposed}?.value === ${JSON.stringify(revised)}`));
        assert.equal(await reviewOpen(), true, "The dialog stays open for the remaining proposal");
        await applyLocal();
        await until(() => evaluate(`${proposed}?.value === "Paragraph 15 explains the scope." && !document.getElementById('tracked-close').disabled`));
        assert.equal(await evaluate(`${doc}.body.dataset.render`), "10", "Applying another proposal must not trigger an intermediate build");
        assert((await workspace.source(file)).includes(revised));
        await applyLocal();
        await loaded(11);
        await until(async () => !(await reviewOpen()));
        assert.match(await workspace.source(file), /Paragraph 15 explains the scope/);
        assert.equal(await evaluate(`${doc}.querySelectorAll('.tracked-mark').length`), 0);

        const guide = "docs/guide.md", heading = "## Scope overview";
        const grouped = await desk.stageChange({ spec, fingerprint: (await desk.changeContext(spec)).fingerprint, explanation: "Rename the section and its guide link.",
            edits: [{ file, before: heading, after: "## Related scope" }, {
                file: guide, before: "#scope-overview", after: "#related-scope", relatedReason: "Update the implementer guide link.",
            }] });
        await until(() => evaluate("!document.getElementById('review-changes').hidden"));
        await evaluate("document.getElementById('review-changes').click()");
        assert.match(await evaluate("document.getElementById('tracked-change').textContent"), /Rename the section/);
        assert.equal(await evaluate(`${block(grouped.id)}?.classList.contains('tracked-callout')`), true,
            "A grouped change appears as a separate diff next to the mapped clause");
        assert.deepEqual(await evaluate("[...document.querySelectorAll('#tracked-change h3')].map(node => node.textContent)"), [file, guide]);
        assert.match(await workspace.source(file), /## Scope overview/);
        assert.match(await readFile(path.join(root, guide), "utf8"), /#scope-overview/);
        await applyLocal();
        await loaded(12);
        await until(async () => !(await reviewOpen()));
        assert.match(await workspace.source(file), /## Related scope/);
        assert.match(await readFile(path.join(root, guide), "utf8"), /#related-scope/);
    });
    await t.test("tracked wording spanning Publisher markup has a diff in the rendered clause", async () => {
        const spec = "Demo", file = "source/Demo/spec.md", desk = workspace.review;
        const { fingerprint } = await desk.changeContext(spec);
        const change = await desk.stageChange({ spec, fingerprint, explanation: "Clarify the formatted sentence.", edits: [{
            file, before: "Paragraph 13 explains a **requirement**.", after: "Paragraph 13 states a **requirement**.",
        }] });
        await until(() => evaluate(`!!${doc}.querySelector('[data-change-id="${change.id}"]')`), 3500);
        const contents = await evaluate(`(() => {
            const mark = ${doc}.querySelector('[data-change-id="${change.id}"]');
            return [mark.querySelector('del').textContent, mark.querySelector('ins').textContent];
        })()`);
        assert.deepEqual(contents, ["explain", "state"]);
        assert.equal(await evaluate(`${doc}.querySelector('[data-change-id="${change.id}"]').nextElementSibling.id`), "sec_14");
        assert.equal(await evaluate(`${doc}.querySelector('#sec_14 strong').textContent`), "requirement");
        await evaluate("document.getElementById('review-changes').click()");
        await command("#tracked-change button", "Reject proposal");
        await until(() => evaluate(`!${doc}.querySelector('[data-change-id="${change.id}"]')`));
        await until(async () => !(await reviewOpen()));
    });
    await t.test("the top apply-all control requires confirmation and leaves unrelated comments open", async () => {
        const spec = "Demo", file = "source/Demo/spec.md", desk = workspace.review;
        const { fingerprint } = await desk.changeContext(spec);
        const open = await desk.saveDraft({ spec, fingerprint, element: "sec_23", body: "No edit suggested for this comment" });
        await desk.stageChange({ spec, fingerprint, explanation: "Independent tracked suggestion.",
            edits: [{ file, before: "Paragraph 22 explains", after: "Paragraph 22 introduces" }] });
        await until(() => evaluate("!document.getElementById('apply-all-changes').disabled"));
        const begin = async () => {
            await evaluate("document.getElementById('apply-all-changes').click()");
            await until(() => evaluate("document.getElementById('confirm-dialog').open"));
        };
        await begin();
        assert.match(await evaluate("document.getElementById('confirm-title').textContent"), /Apply all changes and resolve/);
        assert.match(await evaluate("document.getElementById('confirm-details').textContent"), /Paragraph 22 introduces/);
        await evaluate("document.getElementById('confirm-cancel').click()");
        assert.match(await workspace.source(file), /Paragraph 22 explains/);
        await begin();
        await evaluate("document.getElementById('confirm-yes').click()");
        await loaded(13);
        assert.match(await workspace.source(file), /Paragraph 22 introduces/);
        assert.equal(desk.record(spec).drafts.find(item => item.id === open.id).resolved, false);
    });
    await t.test("draft save confirms while a large review poll is still pending", async () => {
        const spec = "Demo", desk = workspace.review, preview = workspace.previews.get(spec);
        const file = "source/Demo/history.md", oldFingerprint = "synthetic-preview-0";
        const original = "Historical clause";
        let before = "Historical paragraph.\n".repeat(24000) + original;
        const start = before.length - original.length;
        const anchor = { spec, file, element: "", fingerprint: oldFingerprint, sourceHash: digest(before), quote: original,
            start, end: start + original.length, original };
        for (let i = 0; i < 30; i++) {
            const id = `history-${i}`, after = `\n${before}`;
            workspace.state.accepted.push({ id, file, before, beforeHash: digest(before), afterHash: digest(after),
                spans: [{ start: 0, end: 0, replacement: "\n" }],
                fingerprints: [[spec, `synthetic-preview-${i}`, i === 29 ? preview.fingerprint : `synthetic-preview-${i + 1}`]] });
            workspace.state.requests.push({ id, kind: "edit", status: "accepted", spec, file });
            before = after;
        }
        preview.files[file] = digest(before);
        const record = desk.record(spec);
        for (let i = 0; record.drafts.length < 161; i++) {
            const draftAnchor = { ...anchor };
            record.drafts.push({ id: `history-draft-${i}`, state: "draft", body: `Historical comment ${i}`, replies: [],
                anchor: draftAnchor, originalAnchor: draftAnchor });
        }
        for (let i = 0; record.batches.length < 24; i++) {
            const target = { key: `local:history-draft-${i}`, body: `Historical outcome ${i}`, source: { ...anchor } };
            record.batches.push({ id: `history-batch-${i}`, state: "complete", revision: null, items: [
                { id: `history-item-${i}`, state: "edit", body: "Proposed wording", replacement: "Updated clause", target },
            ] });
        }

        const snapshot = desk.ruleSnapshot.bind(desk);
        const firstStart = performance.now();
        assert.equal((await snapshot(spec)).drafts.at(-1).anchor.start, start + 30);
        const cold = performance.now() - firstStart;
        const repeatStart = performance.now();
        const heldSnapshot = await snapshot(spec);
        assert.equal(heldSnapshot.drafts.at(-1).anchor.start, start + 30);
        const repeat = performance.now() - repeatStart;
        t.diagnostic(`Large review ruleSnapshot: cold ${Math.round(cold)} ms; repeat ${Math.round(repeat)} ms`);

        const release = Promise.withResolvers();
        let pending = 0, peak = 0;
        desk.ruleSnapshot = async () => {
            peak = Math.max(peak, ++pending);
            try { await release.promise; return heldSnapshot; }
            finally { pending--; }
        };
        try {
            await until(() => pending === 1);
            await evaluate(`(() => {
                const doc = ${doc}, text = doc.querySelector('#sec_10 p').firstChild;
                const range = doc.createRange(); range.setStart(text, 0); range.setEnd(text, 10);
                const s = ${win}.getSelection(); s.removeAllRanges(); s.addRange(range);
                doc.dispatchEvent(new Event('selectionchange'));
                document.getElementById('selection-comment').click();
                document.getElementById('comment-body').value = 'Save without waiting for review';
            })()`);
            const clicked = performance.now();
            await evaluate("document.getElementById('save-comment').click()");
            await until(() => evaluate("document.getElementById('notice').textContent === 'Comment saved locally.'"), 1500);
            t.diagnostic(`Save Draft click to confirmation with an active poll: ${Math.round(performance.now() - clicked)} ms`);
            assert.equal(pending, 1, "The review response must still be held when Save confirms");
            assert((JSON.parse(await readFile(workspace.stateFile, "utf8"))).reviews[spec].drafts.some(draft => draft.body === "Save without waiting for review"));
            await sleep(1900);
            assert.equal(peak, 1, "Background polls and the post-save refresh must not stack up");
        } finally {
            desk.ruleSnapshot = snapshot;
            release.resolve();
            await until(() => pending === 0);
        }
        assert(repeat < 350, `Repeated large review snapshot took ${Math.round(repeat)} ms`);
        await until(() => evaluate("document.getElementById('comments').textContent.includes('Save without waiting for review')"));
    });
    await t.test("comment sort and filter survive saving a comment and reopening the canvas", async () => {
        const spec = "Demo", desk = workspace.review;
        const post = (element, body) => desk.saveDraft({ spec, element, body, fingerprint: workspace.previews.get(spec).fingerprint });
        const later = await post("sec_5", "Later location, older comment");
        const earlier = await post("sec_3", "Earlier location, newer comment");
        const drafts = desk.record(spec).drafts;
        drafts.find(item => item.id === later.id).created = "2024-01-01T00:00:00Z";
        drafts.find(item => item.id === earlier.id).created = "2025-01-01T00:00:00Z";
        const set = (id, value) => evaluate(`(() => {
            const select = document.getElementById('${id}'); select.value = '${value}'; select.dispatchEvent(new Event('change'));
        })()`);
        const order = () => evaluate(`[...document.querySelectorAll('#comments .thread')].map(card => card.id).filter(id =>
            id === 'thread-local:${later.id}' || id === 'thread-local:${earlier.id}')`);
        const expected = newest => (newest ? [earlier, later] : [later, earlier]).map(item => `thread-local:${item.id}`);
        await evaluate("document.getElementById('list-view').click()");
        await set("thread-filter", "open");
        await until(async () => (await order()).length === 2);
        assert.deepEqual(await order(), expected(true));
        await set("thread-sort", "oldest");
        assert.deepEqual(await order(), expected(false));
        await set("thread-sort", "newest");
        assert.deepEqual(await order(), expected(true));
        await set("thread-filter", "local");
        await until(() => desk.record(spec).preferences?.filter === "local");
        await evaluate(`(() => {
            const doc = ${doc}, text = doc.querySelector('#sec_8 p').firstChild;
            const range = doc.createRange(); range.setStart(text, 0); range.setEnd(text, 10);
            const s = ${win}.getSelection(); s.removeAllRanges(); s.addRange(range);
            doc.dispatchEvent(new Event('selectionchange'));
            document.getElementById('selection-comment').click();
            document.getElementById('comment-body').value = 'Keep selected preferences';
            document.getElementById('save-comment').click();
        })()`);
        await until(() => evaluate("document.getElementById('notice').textContent === 'Comment saved locally.'"));
        const preferences = () => evaluate("[document.getElementById('thread-filter').value,document.getElementById('thread-sort').value,document.getElementById('list-view').getAttribute('aria-pressed')]");
        assert.deepEqual(await preferences(), ["local", "newest", "true"]);
        await rpc("Page.navigate", { url: server.url });
        await until(() => evaluate(`!!${doc}?.querySelector('#sec_8 p') && document.getElementById('list-view').getAttribute('aria-pressed') === 'true'`));
        assert.deepEqual(await preferences(), ["local", "newest", "true"]);
        await until(() => evaluate("document.getElementById('comments').textContent.includes('Keep selected preferences')"));
        assert.deepEqual(await order(), expected(true));
    });
    await t.test("edit plain wording in the document, cancel without writing, and save in place", async () => {
        const file = "source/Demo/spec.md", before = await workspace.source(file);
        const select = (section, phrase) => evaluate(`(() => {
            const node = ${doc}.querySelector('#${section} p'), text = node.firstChild;
            const range = ${doc}.createRange();
            if (${JSON.stringify(phrase)} === null) range.selectNodeContents(node);
            else {
                const start = text.data.indexOf(${JSON.stringify(phrase)});
                range.setStart(text, start); range.setEnd(text, start + ${phrase?.length ?? 0});
            }
            const selection = ${win}.getSelection();
            selection.removeAllRanges(); selection.addRange(range);
            node.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true}));
            return document.getElementById('context-inline-edit').disabled;
        })()`);
        assert.equal(await select("sec_14", null), true, "A phrase spanning Publisher markup cannot be edited inline");
        const open = async () => {
            assert.equal(await select("sec_30", "Paragraph 29"), false);
            await evaluate("document.getElementById('context-inline-edit').click()");
            await until(() => evaluate(`!!${doc}.querySelector('.inline-wording input')`));
        };
        const input = `${doc}.querySelector('.inline-wording input')`;
        await open();
        assert.equal(await evaluate(`${input}.value`), "Paragraph 29");
        await evaluate(`${input}.value = 'Uncommitted input'; ${input}.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true,cancelable:true}))`);
        assert.equal(await evaluate(`!!${input}`), false);
        assert.equal(await workspace.source(file), before);

        await open();
        await evaluate(`${input}.scrollIntoView({block:'center', behavior:'instant'})`);
        const scroll = await evaluate(`${win}.scrollY`);
        const render = Number(await evaluate(`${doc}.body.dataset.render`));
        await evaluate(`${input}.value = 'Revised paragraph'; ${input}.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true,cancelable:true}))`);
        await loaded(render + 1);
        assert.equal(await workspace.source(file), before.replace("Paragraph 29", "Revised paragraph"));
        assert.match(await evaluate(`${doc}.querySelector('#sec_30 p').textContent`), /^Revised paragraph explains/);
        assert(Math.abs(await evaluate(`${win}.scrollY`) - scroll) < 80, "The preview stays near the edited paragraph");
    });
    await t.test("a source change preserves the displayed selection and accepts a new comment without rebuilding", async () => {
        const file = "source/Demo/spec.md", before = await workspace.source(file);
        const count = renders;
        await evaluate(`(() => {
            const node = ${doc}.querySelector('#sec_32 p').firstChild;
            const s = ${win}.getSelection(); s.removeAllRanges();
            const r = ${doc}.createRange(); r.setStart(node, 0); r.setEnd(node, 12); s.addRange(r);
        })()`);
        const quote = await evaluate(`${win}.getSelection().toString()`);
        await writeFile(path.join(root, file), before.replace("Revised paragraph", "Earlier paragraph"));
        await until(() => evaluate("!document.getElementById('source-changed').hidden"));
        assert.equal(await evaluate(`${win}.getSelection().toString()`), quote);
        await evaluate(`(() => {
            ${doc}.dispatchEvent(new KeyboardEvent('keydown', {key:'m',ctrlKey:true,altKey:true,bubbles:true}));
            document.getElementById('comment-body').value = 'From an older render';
            document.getElementById('save-comment').click();
        })()`);
        await until(() => workspace.review.record("Demo").drafts.at(-1).body === "From an older render");
        await until(() => evaluate("document.getElementById('comment-composer').hidden"));
        assert.equal(workspace.review.record("Demo").drafts.at(-1).anchor.quote, quote);
        assert.equal(renders, count);
        await writeFile(path.join(root, file), before);
    });
    await t.test("dark mode remains selected when an older canvas server cannot save it", async () => {
        await evaluate(`(() => {
            const fetch = window.fetch;
            window.fetch = (url, options) => {
                if (!url.endsWith('/api/theme')) return fetch(url, options);
                window.fetch = fetch;
                return Promise.resolve(Response.json({error: 'Unknown API endpoint.'}, {status: 400}));
            };
        })()`);
        await toggleTheme();
        await checkDark();
        assert.match(await evaluate("document.getElementById('notice').textContent"), /Could not save appearance.*active here/);
        assert.equal(await readFile(themeFile, "utf8"), "light", "The failed save does not replace the last saved appearance");
        await toggleTheme();
        await checkLight();
    });
    await t.test("switching specifications retains the PR and renders the selected part of a multi-document diff", async () => {
        const spec = "WoT-Binding", file = `source/${spec}/spec.md`, previous = workspace.command;
        const source = path.join(root, "source", spec), docs = path.join(root, "_work", "docs", spec);
        await mkdir(source, { recursive: true });
        await writeFile(path.join(source, "manifest.json"), JSON.stringify({ output: { sts: "artifacts/second.xml" } }));
        await writeFile(path.join(root, file), "Second part");
        const checked = [];
        workspace.command = async (program, args) => {
            if (program === "git" && args[0] === "cat-file") {
                checked.push(args.at(-1));
                return "";
            }
            if (program !== "dotnet" || args[args.indexOf("--spec") + 1] !== spec) return previous(program, args);
            const out = args[args.indexOf("--out") + 1];
            if (args[1] === "html") {
                await writeFile(path.join(docs, "index.html"), '<body><p id="part">Second part</p></body>');
                await writeFile(path.join(docs, "second.stsmap.json"), JSON.stringify({ schema: 1, map: { part: { file, line: 1 } } }));
            } else if (args[1] === "build") {
                await mkdir(out);
                for (const name of ["companion.xml", "second.xml"]) await writeFile(path.join(out, name), "<standard/>");
            } else if (args[1] === "publish") {
                await mkdir(path.join(out, spec), { recursive: true });
                await writeFile(path.join(out, spec, "diff.html"), "<body><ins>Second part</ins></body>");
            } else assert.fail(`Unexpected command ${args[1]}`);
            return "";
        };
        const select = value => evaluate(`(() => {
            const picker = document.getElementById('spec');
            picker.value = '${value}'; picker.dispatchEvent(new Event('change'));
        })()`);
        try {
            await select(spec);
            await until(() => evaluate(`!!${doc}?.getElementById('part') && !document.getElementById('pr-base-diff').disabled`));
            assert.equal(await evaluate("document.getElementById('pr-tools').textContent"), "PR #9");
            assert.equal(workspace.review.snapshot(spec).drafts.length, 0);
            await viewMode("base");
            await until(() => evaluate(`document.getElementById('pr-base-document').contentDocument?.querySelector('ins')?.textContent === 'Second part'`));
            assert.deepEqual(checked, [`${"a".repeat(40)}^{commit}`, `${"a".repeat(40)}:artifacts/second.xml`]);
            const nextRender = renders + 1;
            await select("Demo");
            await loaded(nextRender);
            assert.equal(await evaluate("document.getElementById('pr-tools').textContent"), "PR #9");
        } finally { workspace.command = previous; }
    });
    await t.test("appearance is restored on a new canvas server with a different origin", async () => {
        await toggleTheme();
        await checkDark();
        const another = await startServer(workspace, "Demo", "reopened-review", themeFile);
        try {
            assert.notEqual(new URL(another.url).origin, new URL(server.url).origin);
            await rpc("Page.navigate", { url: another.url });
            await until(() => evaluate(`location.origin === ${JSON.stringify(new URL(another.url).origin)} &&
                !!${doc}?.querySelector('#sec_8 p') && document.getElementById('dark-mode').checked`));
            await checkDark();
        } finally { await another.close(); }
    });
    await t.test("opening a canvas auto-links a behind branch and only syncs after confirmation", async () => {
        const sends = [], local = "a".repeat(40), remote = "b".repeat(40);
        const ws = new ReviewWorkspace(root, "feature", async input => { sends.push(input); return "queued"; },
            workspace.specs, path.join(root, "sync-state.json"), { requests: [], accepted: [] });
        const pr = { repo: "owner/repo", number: 12, id: "PR12", url: "https://github.com/owner/repo/pull/12",
            head: remote, headRef: "feature", headRepo: "owner/repo", base: "release", baseHead: "c".repeat(40), state: "open", title: "Updates" };
        let checkout = local;
        ws.command = async (program, args) => {
            if (args[0] === "rev-parse") return checkout;
            if (args[0] === "--no-lazy-fetch") return "0\t2";
            return workspace.command(program, args);
        };
        ws.matchingPRs = async () => [pr];
        ws.review.github.pull = async () => ({ ...pr });
        ws.review.github.discussion = async () => ({ threads: [], conversation: [], reviews: [] });
        const panel = await startServer(ws, "Demo", "sync-panel", themeFile);
        const click = id => evaluate(`document.getElementById('${id}').click()`);
        try {
            await rpc("Page.navigate", { url: panel.url });
            await until(() => evaluate(`location.origin === ${JSON.stringify(new URL(panel.url).origin)} &&
                document.getElementById("pr-tools")?.textContent === "PR #12" && !document.getElementById("sync-pr").hidden`));
            await click("pr-tools");
            assert.match(await evaluate("document.getElementById('pr-info').textContent"), /Behind the PR by 2/);
            assert.equal(await evaluate("document.getElementById('publish').disabled"), true);
            assert.equal(await evaluate("document.getElementById('pr-base-diff').disabled"), false);
            await click("sync-pr");
            await click("confirm-cancel");
            assert.equal(sends.length, 0);
            await click("sync-pr");
            await click("confirm-yes");
            await until(() => evaluate("document.getElementById('sync-pr').disabled"));
            assert.equal(sends.length, 1);
            assert.match(sends[0].prompt, /sync-panel/);
            const count = renders;
            checkout = remote;
            await ws.report({ requestId: ws.state.requests[0].id, message: "Fast-forwarded." });
            await loaded(count + 1);
            await until(() => evaluate("document.getElementById('sync-pr').hidden && !document.getElementById('publish').disabled"));
            assert.equal(ws.review.snapshot("Demo").pr.relation, "matched");
        } finally { await panel.close(); }
    });
    await t.test("multiple branch matches offer a choice and do not link until confirmed", async () => {
        const ws = new ReviewWorkspace(root, "feature", workspace.send, workspace.specs, path.join(root, "choices.json"),
            { requests: [], accepted: [] });
        ws.command = workspace.command;
        const choices = [10, 11].map(number => ({ repo: "owner/repo", number, id: `PR${number}`,
            url: `https://github.com/owner/repo/pull/${number}`, head: "synthetic-head", headRef: "feature",
            base: `release-${number}`, baseHead: "base", state: "open", title: `Change ${number}` }));
        ws.matchingPRs = async () => choices;
        ws.review.github.pull = async target => choices.find(pr => pr.url === target || pr.number === target.pr);
        ws.review.github.discussion = async () => ({ threads: [], conversation: [], reviews: [] });
        const panel = await startServer(ws, "Demo", "choose-panel", themeFile);
        try {
            await rpc("Page.navigate", { url: panel.url });
            await until(() => evaluate(`location.origin === ${JSON.stringify(new URL(panel.url).origin)} &&
                document.getElementById("pr-panel")?.open && document.getElementById("pr-choice").options.length === 3`));
            assert.equal(ws.review.snapshot("Demo").pr, null);
            await evaluate(`(() => {
                const picker = document.getElementById('pr-choice');
                picker.selectedIndex = 2;
                picker.dispatchEvent(new Event("change"));
                document.getElementById("link-pr").click();
            })()`);
            assert.equal(ws.review.snapshot("Demo").pr, null);
            await evaluate("document.getElementById('confirm-yes').click()");
            await until(() => evaluate("document.getElementById('pr-tools').textContent === 'PR #11'"));
        } finally { await panel.close(); }
    });
    assert.deepEqual(exceptions, []);
});

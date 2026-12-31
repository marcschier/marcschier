import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { ReviewWorkspace, digest, sourceRange, applyReplacement, addedLines, contained, parseTarget } from "./workspace.mjs";
import { startServer } from "./server.mjs";
import { marker, revision } from "./github-review.mjs";
import { latestDirective, parseRules, readRules, writeRule } from "./rules.mjs";
import { fixtureReport } from "./rule-check-fixture.mjs";
import { reviewBatches } from "./rule-scope.mjs";

async function fixture(t, branch = "feature") {
    const root = await mkdtemp(path.join(os.tmpdir(), "opc-review-test-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const file = "source/Demo/spec.md";
    await mkdir(path.join(root, "source", "Demo"), { recursive: true });
    await mkdir(path.join(root, "_work", "docs", "Demo"), { recursive: true });
    const content = "## Scope {#sec-scope}\r\n\r\nA **bold** requirement.\r\nAnother line.\r\n";
    await writeFile(path.join(root, file), content);
    await writeFile(path.join(root, "source", "Demo", "manifest.json"), "{}");
    await writeFile(path.join(root, "_work", "docs", "Demo", "index.html"), '<html><body><section id="sec_1"><p>A <strong>bold</strong> requirement.</p></section></body></html>');
    const sends = [];
    const workspace = new ReviewWorkspace(root, branch, async input => { sends.push(input); return "message-1"; }, [{ name: "Demo", main: file }], path.join(root, "state.json"), { version: 1, requests: [], accepted: [] });
    workspace.command = async (program, args) => {
        if (program === "git" && args.join(" ") === "branch --show-current") return `${branch}\n`;
        if (program === "git" && args.join(" ") === "rev-parse HEAD") return "fixture-head\n";
        throw new Error(`Unexpected command ${program} ${args.join(" ")}`);
    };
    const refreshPreview = async () => workspace.previews.set("Demo", { map: { sec_1: { file, line: 1, endLine: 4, generated: false }, sec_2: { file: "source/Demo/manifest.json", line: 1, generated: true } }, files: { [file]: digest(await workspace.source(file)), "source/Demo/manifest.json": digest("{}") }, fingerprint: await workspace.fingerprint("Demo") });
    await refreshPreview();
    const input = { spec: "Demo", anchor: "sec_1", quote: "requirement", sourceHash: digest(content), instruction: "Clarify" };
    const make = async (quote, extra = {}) => ({ spec: "Demo", element: "sec_1", quote, context: "Mock selection",
        fingerprint: workspace.previews.get("Demo").fingerprint, body: `Comment on ${quote}`, ...extra });
    return { workspace, root, file, content, sends, refreshPreview, input, make };
}

test("118 rules and 118 sections schedule linear obligations grouped by topic", () => {
    const rules = Array.from({ length: 118 }, (_, i) => ({ id: `RULE-${100 + i}`, group: `Topic ${i % 10}`, text: "a".repeat(600) }));
    const sections = Array.from({ length: 118 }, (_, i) => ({ id: `s${i + 1}`, size: 1000 }));
    const plan = reviewBatches(rules, sections);
    assert(plan.length <= 40, `Unexpected ${plan.length} requests`);
    for (const pass of ["rules", "sections", "cross", "verify"]) {
        const checks = plan.filter(batch => batch.pass === pass).flatMap(batch => batch.checks);
        const actual = checks.map(item => pass === "sections" ? item.section : item.rule);
        assert.deepEqual(actual.sort(), (pass === "sections" ? sections : rules).map(item => item.id).sort());
    }
    assert(plan[0].checks.every(item => rules.find(rule => rule.id === item.rule).group === "Topic 0"));
});

test("compact review filters irrelevant rules without excluding literal matches or losing a verdict", async t => {
    const { workspace, root, file, refreshPreview } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    await writeFile(path.join(root, "rules.md"), Array.from({ length: 34 }, (_, index) =>
        `### RULE-${100 + index}: Rule ${index}\n${index === 0 ? "**Forbidden:** requirement" : "Check prose."}`).join("\n"));
    await refreshPreview();
    await checks.start(spec, "panel");
    const run = checks.runs.get(spec);
    const example = { rule: "RULE-100", file, first: 3, last: 3, original: "requirement", impact: "Undefined term." };
    const markdown = run.sections.find(section => section.file === file), manifest = run.sections.find(section => section.file !== file);
    let checked = false;
    while (run.state === "running") {
        const request = checks.read(run.id, run.batch);
        const report = fixtureReport(request, [example]);
        if (request.pass === "rules") {
            for (const result of report.results) Object.assign(result, { appliesTo: [manifest.id], exclusionReason: "Only configuration." });
        }
        if (request.pass === "sections") {
            checked = true;
            assert.deepEqual(request.sections.find(section => section.id === markdown.id).applicableRules, ["RULE-100"]);
            assert.equal(request.sections.find(section => section.id === manifest.id).applicableRules.length, 34);
            assert.equal(report.findings[0].rule, example.rule);
        }
        await checks.report(report);
    }
    assert(checked);
    assert.equal(run.state, "complete");
    assert.equal(run.findings.length, 1);
    assert.equal(checks.coverage(spec, run.id, "RULE-101").find(row => row.id === markdown.id).rules.outcome, "notApplicable");
});

test("pause, provider restart and resume retain completed checks, not write permission or outstanding tokens", async t => {
    const { workspace, root, file, sends } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    await writeFile(path.join(root, "rules.md"), "### RULE-001: Name the obligation\n");
    const run = await checks.start(spec, "panel", undefined, { automatic: true });
    const finding = { file, first: 3, last: 3, rule: "RULE-001", original: "requirement", impact: "Unclear." };
    await checks.report(fixtureReport(checks.read(run.id, run.batch), [finding]));
    const obsolete = fixtureReport(checks.read(run.id, run.batch), [finding]);
    await checks.pause(spec, run.id);
    await assert.rejects(checks.report(obsolete), /no longer active/);
    const saved = await readFile(workspace.stateFile, "utf8");
    const ws = new ReviewWorkspace(root, workspace.branch, workspace.send, workspace.specs, workspace.stateFile, JSON.parse(saved), digest(saved));
    ws.command = workspace.command;
    ws.previews.set(spec, workspace.previews.get(spec));
    const restored = ws.review.ruleCheck;
    await restored.rebuilt(spec, "new");
    const current = restored.runs.get(spec);
    assert.equal(current.state, "paused");
    assert.equal(current.automatic, false);
    assert.equal(current.findings.length, 1);
    assert.equal(current.results.size, run.results.size);
    assert.equal(sends.length, 2);
    await restored.resume(spec, run.id, "new", false);
    assert.equal(restored.read(run.id, current.batch).pass, "sections");
    await assert.rejects(restored.report(obsolete), /no longer active/);
    for (let i = 0; i < 2; i++)
        await restored.report({ id: run.id, batch: current.batch, findings: [], results: [] });
    assert.equal(current.state, "paused");
    assert.equal(sends.length, 4);
    await restored.clear(spec);
    await restored.rebuilt(spec);
    assert(!restored.runs.has(spec));
});

test("automatic verification applies only safe prose per batch and rechecks the changed section once", async t => {
    const { workspace, root, file, content, refreshPreview } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    await writeFile(path.join(root, "rules.md"), Array.from({ length: 13 }, (_, i) => `### RULE-${100 + i}: Rule ${i}\nCheck each term.`).join("\n"));
    await refreshPreview();
    const run = await checks.start(spec, "panel", undefined, { automatic: true });
    const finding = { rule: "RULE-100", file, first: 3, last: 3, original: "requirement", replacement: "obligation",
        impact: "Wrong name", verification: "Checked the definition and unchanged outcome." };
    const unsafe = { ...finding, rule: "RULE-101", first: 4, last: 4, original: "Another line", replacement: "Another line shall change" };
    let partial = false, targeted = false;
    for (let count = 0; run.state === "running" && count < 30; count++) {
        const request = checks.read(run.id, run.batch);
        const edited = (await workspace.source(file)).includes("obligation");
        if (request.pass === "verify" && edited) partial = true;
        if (request.pass === "recheck") {
            assert(!targeted);
            targeted = true;
            assert.deepEqual(request.sections.map(section => section.file), [file]);
            assert.match(request.sections[0].source, /obligation/);
            assert.equal(run.automatic, false);
        }
        await checks.report(fixtureReport(request, edited ? [unsafe] : [finding, unsafe]));
    }
    assert.equal(run.state, "complete", run.error);
    assert(partial && targeted);
    assert.equal(run.appliedCount, 1);
    assert.equal(await workspace.source(file), content.replace("requirement", "obligation"));
    assert.equal(run.findings.length, 1);
    assert.equal(workspace.state.accepted.length, 1);
    await workspace.undo();
    assert.equal(await workspace.source(file), content);
});

test("an automatic run never edits an unconfirmed finding, fenced example or new obligation", async t => {
    const { workspace, root, file, refreshPreview } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    const source = "## Scope\n```\nexample text\n```\nA device reports data.\nA sample.\n";
    await writeFile(path.join(root, file), source);
    await writeFile(path.join(root, "rules.md"), "### RULE-001: Style\n");
    await refreshPreview();
    workspace.previews.get(spec).map.sec_1.endLine = 6;
    const run = await checks.start(spec, "panel", undefined, { automatic: true });
    const issue = (line, original, replacement) => ({ rule: "RULE-001", file, first: line, last: line, original, replacement,
        impact: "Make precise", verification: "Checked surrounding wording." });
    const examples = [issue(3, "example text", "example content"), issue(5, "reports", "shall report")];
    while (run.state === "running") {
        const request = checks.read(run.id, run.batch);
        if (request.pass === "verify") examples.push(issue(6, "sample", "specimen"));
        await checks.report(fixtureReport(request, examples));
    }
    assert.equal(run.state, "complete");
    assert.equal(run.findings.length, 3);
    assert.equal(workspace.state.accepted.length, 0);
    assert.equal(await workspace.source(file), source);
});

test("manual fixes preserve coverage for unchanged sections even when lines shift", async t => {
    const { workspace, root, file, refreshPreview } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    await writeFile(path.join(root, file), "## Scope\nA requirement.\n## Details\nMore information.\n");
    await writeFile(path.join(root, "rules.md"), "### RULE-001: Style\n");
    await refreshPreview();
    const run = await checks.start(spec, "panel");
    const issue = { rule: "RULE-001", file, first: 2, last: 2, original: "A requirement.", replacement: "A requirement.\nMore context.",
        impact: "Missing introduction", verification: "No obligation changed." };
    while (run.state === "running") await checks.report(fixtureReport(checks.read(run.id, run.batch), [issue]));
    await checks.fix(spec, run.id);
    const [change] = workspace.review.bulkPlan(spec).changes;
    await workspace.review.decideChange({ id: change.id, batchId: change.batchId, accept: true });
    await refreshPreview();
    await checks.rebuilt(spec);
    const current = checks.runs.get(spec);
    const next = checks.read(current.id, current.batch);
    assert.equal(next.pass, "recheck");
    assert.deepEqual(next.sections.map(item => item.title), ["Scope"]);
    await checks.report(fixtureReport(next, []));
    assert.equal(current.state, "complete");
    const details = checks.coverage(spec, current.id, issue.rule).find(item => item.title === "Details");
    assert.equal(details.first, 4);
    assert.equal(details.sections.outcome, "compliant");
});

test("a rule check cannot declare complete coverage from line ranges while a numbered rule was skipped", async t => {
    const { workspace, root, file, refreshPreview } = await fixture(t);
    await writeFile(path.join(root, "rules.md"), "### RULE-001: Avoid bold\nFlag bold.\n### RULE-002: Avoid requirement\nUse obligation.\n");
    await refreshPreview();
    const checks = workspace.review.ruleCheck;
    await checks.start("Demo", "panel");
    const run = checks.runs.get("Demo");
    const { id } = run;
    const { files, batch } = checks.read(id, run.batch);
    const coverage = files.map(({ file, lines }) => ({ file, first: 1, last: lines }));
    const finding = { file, first: 3, last: 3, rule: "RULE-001", original: "bold", impact: "Unexpected emphasis." };
    await checks.report({ id, batch, coverage, findings: [finding], results: [] });
    assert.notEqual(run.state, "complete");
    assert(checks.snapshot("Demo", run.rulesHash).progress.remaining > 0);
    await assert.rejects(checks.report({ id, batch, findings: [], results: [] }), /no longer active/);
    while (run.state === "running") {
        const request = checks.read(id, run.batch);
        const report = fixtureReport(request, [finding]);
        if (request.pass === "rules") report.results = report.results.filter(result => result.rule === "RULE-001");
        await checks.report(report);
    }
    assert.equal(run.state, "incomplete");
    assert.equal(run.gaps.length, run.sections.length);
    assert(run.gaps.every(item => item.rule === "RULE-002" && item.pass === "rules"));
    assert.equal(checks.coverage("Demo", id, "RULE-002")[0].rules.outcome, "unchecked");
    await assert.rejects(checks.fix("Demo", id), /Complete the rule check/);
});

test("a rule check reviews unmapped sources, verifies each pass and prepares only unique verified editorial fixes", async t => {
    const { workspace, root, file, refreshPreview, content, sends } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck, rule = "RULE-001", profile = "source/Demo/profile.json";
    const rulesPath = path.join(root, "rules.md");
    await writeFile(rulesPath, `### ${rule}: Name each result\n\nUse the defined name.\n`);
    await writeFile(path.join(root, profile), '{"result":"unspecified"}');
    const nodeset = "source/Demo/Demo.NodeSet2.xml";
    await writeFile(path.join(root, nodeset), "<UANodeSet/>");
    const ctt = "source/Demo/ctt-server.md";
    await writeFile(path.join(root, ctt), "Conformance expectations");
    const guide = "source/Demo/guide.md";
    await writeFile(path.join(root, guide), "# One\n\n```md\n# Not a heading\n```\n## Two\n\nExample.");
    await refreshPreview();
    await checks.start(spec, "test-panel");
    const run = checks.runs.get(spec), { id, batch } = run;
    const context = checks.read(id, batch);
    assert.deepEqual(context.rules.map(rule => rule.id), ["RULE-001"]);
    assert.deepEqual(context.files.map(entry => entry.file).sort(), [ctt, file, nodeset, profile, guide, "source/Demo/manifest.json"].sort());
    assert.equal(context.files.find(entry => entry.file === guide).editable, false);
    assert.deepEqual(context.sections.filter(item => item.file === guide).map(item => [item.first, item.last]), [[1, 5], [6, 8]]);
    assert.match(sends[0].prompt, /Review by rule/);
    const editorial = { file, first: 3, last: 3, rule, original: "requirement", replacement: "obligation", impact: "Name the obligation.",
        verification: "Checked the owning clause. The validation outcome stays the same even when the optional field is omitted." };
    const decision = { file: profile, first: 1, last: 1, rule, original: "unspecified", impact: "The failure result is unclear.", decision: true };
    await assert.rejects(checks.report({ id, batch, results: [], findings: [{ ...editorial, original: "not in the source" }] }), /unique range/);
    await assert.rejects(checks.report({ id, batch, results: [], findings: [{ ...decision, replacement: "failure", verification: "Tested." }] }), /editable Markdown/);
    const passes = new Set();
    while (run.state === "running") {
        const request = checks.read(id, run.batch);
        passes.add(request.pass);
        if (request.pass === "verify") assert.equal(request.earlierFindings.length, 2);
        const report = fixtureReport(request, [editorial, decision]);
        if (request.batch === batch) report.results.pop();
        await checks.report(report);
        if (request.batch === batch) assert.equal(checks.read(id, run.batch).checks.length, 1);
    }
    const snapshot = (await workspace.review.ruleSnapshot(spec)).ruleCheck;
    assert.deepEqual([...passes], ["rules", "sections", "cross", "verify"]);
    assert.equal(snapshot.state, "complete");
    assert.equal(snapshot.progress.remaining, 0);
    assert.equal(snapshot.findings.length, 2);
    assert.equal(snapshot.findings.find(entry => entry.file === file).anchor, "sec_1");
    assert.equal(snapshot.findings.find(entry => entry.file === profile).anchor, undefined);
    await writeFile(rulesPath, `### ${rule}: Changed rule\n`);
    await assert.rejects(checks.fix(spec, id), /Editorial rules changed/);
    await writeFile(rulesPath, `### ${rule}: Name each result\n\nUse the defined name.\n`);
    assert.deepEqual(await checks.fix(spec, id), { count: 1 });
    assert.equal(await workspace.source(file), content);
    assert.match(workspace.review.snapshot(spec).changes[0].body, /Regression check/);
    await checks.clear(spec);
    assert.equal((await workspace.review.ruleSnapshot(spec)).ruleCheck, null);
    assert.equal(workspace.review.snapshot(spec).changes.length, 1);
    await assert.rejects(checks.report({ id, batch, results: [], findings: [] }), /no longer active/);
});

test("handwritten exceptions after an example reach the reviewer without being replaced by a rule revision", () => {
    const source = "## Wording\n### RULE-001: Terms\n**Issue:** Vague\n**Change:** Be precise\n**Before:** X\n**After:** Y\n" +
        "Except in quoted text.\n\n```md\n### RULE-099: Example only\n```\n### RULE-002: Another rule\n";
    const registry = parseRules(source);
    assert.deepEqual([...registry.rules.keys()], ["RULE-001", "RULE-002"]);
    assert.match(registry.rules.get("RULE-001").reviewText, /Except in quoted text/);
    assert.doesNotMatch(registry.rules.get("RULE-001").reviewText, /Another rule/);
    const revised = writeRule(source, "RULE-001", { ...sampleRule, group: "Wording" }, "a".repeat(64), "b".repeat(64));
    assert.match(parseRules(revised).rules.get("RULE-001").reviewText, /Except in quoted text/);
});

test("literal checks distinguish forbidden, case, and formatting examples from compliant counterparts", async t => {
    const { workspace, file, root, refreshPreview } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    const corpus = [
        ["Forbidden", "old term", "old term", "new term"],
        ["Capitalization", "Server", "server", "Server"],
        ["Before", "**incorrect**", "**incorrect**", "**correct**"],
    ];
    await writeFile(path.join(root, "rules.md"), corpus.map(([kind, literal], i) =>
        `### RULE-00${i + 1}: ${kind}\n**${kind}:** ${literal}\n`).join("\n"));
    await writeFile(path.join(root, file), corpus.map(([, , before, after]) => `${before} and ${after}`).join("\n") +
        "\nold term again.\nold terminology is different.\n");
    await refreshPreview();
    await checks.start(spec, "panel");
    const run = checks.runs.get(spec), request = checks.read(run.id, run.batch);
    assert.deepEqual(request.candidates.map(hit => [hit.line, hit.original]), [[1, "old term"], [4, "old term"], [2, "server"], [3, "**incorrect**"]]);
    const examples = request.candidates.slice(1).map(hit => ({ file, rule: hit.rule, first: hit.line, last: hit.line,
        original: hit.original, impact: `Incorrect ${hit.kind}` }));
    await checks.report(fixtureReport(request, examples));
    const retry = checks.read(run.id, run.batch);
    assert.deepEqual(retry.checks, [{ rule: "RULE-001", section: request.candidates[0].section }]);
    await checks.report({ ...fixtureReport(retry, [examples[0]]), exceptions: [{ id: retry.candidates[0].id, reason: "Quoted historical term." }] });
    assert.equal(run.exceptions.size, 1);
    while (run.state === "running") {
        const current = checks.read(run.id, run.batch);
        const report = fixtureReport(current, examples);
        if (current.pass === "verify") {
            assert.deepEqual(current.candidates.map(hit => hit.line), [1, 5]);
            report.exceptions = current.candidates.map(hit => ({ id: hit.id, reason: hit.line === 1 ? "Historical quote." : "Part of terminology." }));
        }
        await checks.report(report);
    }
    assert.equal(run.state, "complete");
    assert.equal(run.findings.length, 3);
});

test("decisions, conflicting fixes, and duplicate occurrences leave only independent safe edits to stage", async t => {
    const { workspace, root, file, refreshPreview } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    await writeFile(path.join(root, "rules.md"), "### RULE-001: Be precise\n### RULE-002: Use the defined terms\n");
    await refreshPreview();
    await checks.start(spec, "panel");
    const run = checks.runs.get(spec);
    const example = (rule, line, original, replacement) => ({ rule, file, first: line, last: line, original,
        replacement, impact: "Term is inconsistent.", verification: "Checked the definition and unchanged obligation." });
    const examples = [example("RULE-001", 3, "requirement", "obligation"), example("RULE-002", 3, "**bold** requirement", "condition"),
        example("RULE-001", 4, "Another line", "Next line"), example("RULE-002", 4, "Another line", "Next line")];
    while (run.state === "running") {
        const request = checks.read(run.id, run.batch);
        const report = fixtureReport(request, examples);
        if (request.pass === "cross") report.findings[0] = { ...report.findings[0], replacement: "rule" };
        await checks.report(report);
    }
    assert.equal(run.findings.filter(item => item.decision && item.conflict && item.replacement === undefined).length, 2);
    assert.deepEqual(await checks.fix(spec, run.id), { count: 1 });
    const [change] = workspace.review.bulkPlan(spec).changes;
    assert.equal(change.edits[0].replacement, "Next line");
    await workspace.review.decideChange({ id: change.id, batchId: change.batchId, accept: true });
    assert.equal(run.state, "awaitingRebuild");
    await refreshPreview();
    await checks.rebuilt(spec);
    const next = checks.runs.get(spec);
    assert.notEqual(next.id, run.id);
    assert.equal(next.state, "running");
    assert.equal(next.fingerprint, await workspace.fingerprint(spec));
    assert.match(checks.read(next.id, next.batch).sections.find(part => part.file === file).source, /Next line/);
    await checks.rebuilt(spec);
    assert.equal(checks.runs.get(spec), next);
});

test("wrong, repeated and stale reports cannot advance coverage; clearing cancels queued work", async t => {
    const { workspace, root, file, refreshPreview, sends } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    await writeFile(path.join(root, "rules.md"), "### RULE-001: Be precise\n");
    await refreshPreview();
    await checks.start(spec, "panel");
    const run = checks.runs.get(spec), request = checks.read(run.id, run.batch);
    const report = fixtureReport(request, []);
    const [verdict] = report.results;
    for (const results of [[verdict, verdict], [{ ...verdict, evidence: " " }], [{ ...verdict, rule: "RULE-999" }],
        [{ ...verdict, outcome: "violation" }]]) await assert.rejects(checks.report({ ...report, results }), /outcome|findings/);
    assert.equal(run.results.size, 0);
    await writeFile(path.join(root, file), "External change.\n");
    await assert.rejects(checks.report(report), /changed during review/);
    assert.equal(run.state, "failed");
    assert.equal(sends.length, 1);
    await refreshPreview();
    await checks.start(spec, "panel");
    const next = checks.runs.get(spec);
    await checks.clear(spec);
    assert.throws(() => checks.read(next.id, next.batch), /no longer active/);
    assert.equal(sends.length, 2);
});

test("compliance needs exact section evidence and a disputed correction cannot be staged", async t => {
    const { workspace, file, root, refreshPreview } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck;
    const rulesFile = path.join(root, "rules.md");
    await writeFile(rulesFile, "### RULE-001: Terminology\n### RULE-2: Missing zeroes\n");
    await refreshPreview();
    await assert.rejects(checks.start(spec, "panel"), /Unrecognized rule heading/);
    await writeFile(rulesFile, "### RULE-001: Terminology\n");
    await checks.start(spec, "panel");
    const run = checks.runs.get(spec);
    const request = checks.read(run.id, run.batch);
    const report = fixtureReport(request, []);
    const target = report.results.find(result => result.section === request.sections.find(part => part.file === file).id);
    target.excerpt = "This passage never occurs in the section.";
    await checks.report(report);
    const retry = checks.read(run.id, run.batch);
    assert.deepEqual(retry.checks, [{ rule: target.rule, section: target.section }]);
    const finding = { rule: target.rule, file, first: 3, last: 3, original: "requirement", replacement: "obligation",
        impact: "Terminology", verification: "Same definition in the governing clause." };
    while (run.state === "running") {
        const next = checks.read(run.id, run.batch);
        await checks.report(fixtureReport(next, next.pass === "verify" ? [] : [finding]));
    }
    assert.equal(run.findings[0].decision, true);
    assert.match(run.findings[0].conflict, /did not confirm/);
    await assert.rejects(checks.fix(spec, run.id), /No editorial fixes/);
});

test("the verification pass finds an omitted occurrence in another file even after clean section reports", async t => {
    const { workspace, root, file, refreshPreview } = await fixture(t);
    const spec = "Demo", checks = workspace.review.ruleCheck, other = "source/Demo/example.md";
    await writeFile(path.join(root, "rules.md"), "### RULE-001: Terminology\nUse the defined term.\n");
    await writeFile(path.join(root, other), "A repeated requirement.\n");
    await refreshPreview();
    await checks.start(spec, "panel");
    const run = checks.runs.get(spec);
    const finding = { rule: "RULE-001", file, first: 3, last: 3, original: "requirement", impact: "Undefined term." };
    const repeated = { ...finding, file: other, first: 1, last: 1 };
    let verified = false;
    while (run.state === "running") {
        const next = checks.read(run.id, run.batch);
        if (next.pass === "verify") {
            assert.deepEqual(next.candidates.map(item => [item.file, item.line, item.column]), [[other, 1, 12]]);
            await checks.report(fixtureReport(next, verified ? [finding, repeated] : [finding]));
            verified = true;
        } else await checks.report(fixtureReport(next, [finding]));
    }
    assert.equal(run.state, "complete");
    assert.deepEqual(run.findings.map(item => item.file), [file, other]);
});

test("inline wording requires an exact current selection and records an undoable local edit", async t => {
    const { workspace, root, file, content, refreshPreview } = await fixture(t);
    const input = { spec: "Demo", anchor: "sec_1", quote: "requirement", replacement: "condition *A*",
        fingerprint: workspace.previews.get("Demo").fingerprint, sourceHash: digest(content) };
    await assert.rejects(workspace.saveInlineEdit({ ...input, quote: "missing text" }), /exact authored Markdown/);
    await assert.rejects(workspace.saveInlineEdit({ ...input, anchor: "sec_2" }), /exact authored Markdown/);
    await assert.rejects(workspace.saveInlineEdit({ ...input, replacement: "new\nparagraph" }), /single line/);
    await writeFile(path.join(root, file), `${content}External edit.\r\n`);
    await refreshPreview();
    await assert.rejects(workspace.saveInlineEdit(input), /preview or source changed/);
    assert.equal(workspace.state.requests.length, 0);
    assert.equal(await workspace.source(file), `${content}External edit.\r\n`);
    await writeFile(path.join(root, file), content);
    await refreshPreview();
    const accepted = await workspace.saveInlineEdit(input);
    assert.equal(accepted.status, "accepted");
    assert.equal(await workspace.source(file), content.replace("requirement", "condition \\*A\\*"));
    await workspace.undo();
    assert.equal(await workspace.source(file), content);
});

test("source ranges preserve CRLF and reject invalid lines", () => {
    assert.deepEqual(sourceRange("one\r\nsecond\nthird", 2, 2), { start: 5, end: 12 });
    assert.throws(() => sourceRange("one", 0, 1), /Invalid/);
    assert.throws(() => sourceRange("one", 1, 2), /Invalid/);
});
test("replacement is hash-guarded and preserves source newline convention", () => {
    const text = "one\r\ntwo\r\n";
    const request = { start: 5, end: 10, original: "two\r\n", replacement: "new\nline\n", sourceHash: digest(text) };
    assert.equal(applyReplacement(text, request), "one\r\nnew\r\nline\r\n");
    assert.throws(() => applyReplacement(text + "external", request), /Source changed/);
});
test("only added PR lines may receive new inline comments", () => {
    assert.deepEqual([...addedLines("@@ -1,3 +1,4 @@\n context\n-old\n+new\n+extra\n tail\n@@ -20 +21 @@\n-x\n+y")], [2, 3, 21]);
    assert.equal(addedLines().size, 0);
});
test("cross-repository targets are structured, not shell commands", () => {
    assert.deepEqual(parseTarget("https://github.com/OPCF-Members/Demo/pull/42"), { repo: "OPCF-Members/Demo", pr: 42 });
    assert.throws(() => parseTarget("https://evil.example/OPCF-Members/Demo/pull/42"), /Enter/);
    assert.throws(() => parseTarget("owner/repo; rm stuff"), /Enter/);
});
test("contained paths reject traversal and junction escape", async t => {
    const { root } = await fixture(t);
    const source = path.join(root, "source");
    await assert.rejects(contained(source, "../_work/docs/Demo/index.html"), /escapes/);
    await symlink(path.join(root, "_work"), path.join(source, "escape"), "junction");
    await assert.rejects(contained(source, "escape/docs/Demo/index.html"), /escapes/);
});
test("exact and formatted selections use reliable source ranges", async t => {
    const { workspace, input } = await fixture(t);
    const exact = await workspace.selection(input);
    assert.equal(exact.original, "requirement"); assert.equal(exact.exact, true); assert.equal(exact.line, 3);
    const formatted = await workspace.selection({ ...input, quote: "A bold requirement." });
    assert.equal(formatted.exact, false); assert.match(formatted.original, /\*\*bold\*\*/);
    assert.equal((await workspace.selection({ spec: "Demo", anchor: "sec_2" })).generated, true);
    await assert.rejects(workspace.createEdit({ ...input, anchor: "sec_2" }, "panel"), /read-only/);
});
test("agent proposals are durable and cannot mutate until accepted; undo restores bytes", async t => {
    const { workspace, input, content, file, root, sends } = await fixture(t);
    const request = await workspace.createEdit(input, "panel-one");
    assert.equal(sends.length, 1);
    assert.match(sends[0].prompt, /panel-one/);
    await workspace.propose({ requestId: request.id, replacement: "rule", explanation: "Clearer" });
    assert.equal(await workspace.source(file), content);
    const persisted = JSON.parse(await readFile(workspace.stateFile, "utf8"));
    const rehydrated = new ReviewWorkspace(root, "feature", workspace.send, workspace.specs, workspace.stateFile, persisted);
    assert.equal(rehydrated.readRequest(request.id).replacement, "rule");
    await workspace.decide(request.id, true);
    assert.equal(await workspace.source(file), content.replace("requirement", "rule"));
    assert.equal(workspace.previews.size, 0);
    await workspace.undo();
    assert.equal(await workspace.source(file), content);
    assert.equal(workspace.readRequest(request.id).status, "undone");
});
test("stale selection, stale proposal and stale undo never overwrite external edits", async t => {
    const { workspace, root, file, input, content, refreshPreview } = await fixture(t);
    const request = await workspace.createEdit({ ...input, replacement: "rule" }, "panel");
    await writeFile(path.join(root, file), content + "external\r\n");
    await assert.rejects(workspace.decide(request.id, true), /Source changed/);
    await refreshPreview();
    await assert.rejects(workspace.createEdit(input, "panel"), /source changed/i);
    await workspace.decide(request.id, false);
    const updated = await workspace.selection(input);
    const second = await workspace.createEdit({ ...input, sourceHash: updated.sourceHash, replacement: "rule" }, "panel");
    await workspace.decide(second.id, true);
    await writeFile(path.join(root, file), "independent change");
    await assert.rejects(workspace.undo(), /Undo refused/);
    assert.equal(await workspace.source(file), "independent change");
});
test("rejected requests cannot be revived by a late agent response", async t => {
    const { workspace, input } = await fixture(t);
    const request = await workspace.createEdit(input, "panel");
    await workspace.decide(request.id, false);
    await assert.rejects(workspace.propose({ requestId: request.id, replacement: "late", explanation: "Late" }), /no longer/);
});
test("failed session dispatch is persisted explicitly and does not leave a phantom queue", async t => {
    const { workspace, input } = await fixture(t);
    workspace.send = async () => { throw new Error("Disconnected"); };
    await assert.rejects(workspace.createEdit(input, "panel"), /Disconnected/);
    const saved = JSON.parse(await readFile(workspace.stateFile, "utf8"));
    assert.equal(saved.requests[0].status, "failed");
    assert.match(saved.requests[0].message, /Could not send/);
});
test("manual invalid input cannot persist a queued rewrite", async t => {
    const { workspace, input } = await fixture(t);
    await assert.rejects(workspace.createEdit({ ...input, replacement: 123 }, "panel"), /Invalid replacement/);
    assert.equal(workspace.state.requests.length, 0);
});
test("questions persist context and answers without changing source, then explicitly become edit proposals", async t => {
    const { workspace, input, file, content, sends } = await fixture(t);
    const question = await workspace.createQuestion({ ...input, instruction: "What is this?", renderedText: "A bold requirement." }, "panel");
    assert.equal(question.kind, "question");
    assert.equal(question.quote, "requirement");
    assert.match(question.context, /\*\*bold\*\*/);
    assert.match(sends[0].prompt, /not for a rewrite/);
    assert.match(sends[0].prompt, /report_request/);
    await assert.rejects(workspace.propose({ requestId: question.id, replacement: "rule", explanation: "No" }), /no longer/);
    await assert.rejects(workspace.decide(question.id, true), /Questions cannot/);
    await workspace.report({ requestId: question.id, message: "This is a normative requirement." });
    assert.equal(await workspace.source(file), content);
    const followup = await workspace.createQuestion({ parentId: question.id, instruction: "Why is it needed?" }, "panel");
    assert.deepEqual(followup.discussion, [{ question: "What is this?", answer: "This is a normative requirement." }]);
    assert.equal(followup.original, question.original);
    await workspace.report({ requestId: followup.id, message: "It defines interoperable behaviour." });
    const draft = await workspace.createEdit({ questionId: followup.id, instruction: "Clarify it using that explanation." }, "panel");
    assert.equal(draft.kind, "edit");
    assert.equal(draft.discussion.length, 2);
    assert.equal(draft.questionId, followup.id);
    assert.equal(draft.start, question.start);
    await workspace.propose({ requestId: draft.id, replacement: "interoperability requirement", explanation: "Clarified intent." });
    assert.equal(await workspace.source(file), content);
    await workspace.decide(draft.id, true);
    assert.equal(await workspace.source(file), content.replace("requirement", "interoperability requirement"));
    const persisted = JSON.parse(await readFile(workspace.stateFile, "utf8"));
    assert.equal(persisted.requests[0].message, "This is a normative requirement.");
});
test("questions allow read-only generated content but cannot convert it to a Markdown edit", async t => {
    const { workspace } = await fixture(t);
    const question = await workspace.createQuestion({ spec: "Demo", anchor: "sec_2", quote: "Overview", renderedText: "Generated overview", sourceHash: digest("{}"), instruction: "Explain this." }, "panel");
    assert.equal(question.generated, true);
    await workspace.report({ requestId: question.id, message: "The manifest supplies this." });
    await assert.rejects(workspace.createEdit({ questionId: question.id, instruction: "Rewrite" }, "panel"), /read-only/);
});
test("old question answers cannot silently target changed source, and cancellation rejects late answers", async t => {
    const { workspace, input, root, file, content, refreshPreview } = await fixture(t);
    const question = await workspace.createQuestion({ ...input, renderedText: "requirement" }, "panel");
    await workspace.decide(question.id, false);
    await assert.rejects(workspace.report({ requestId: question.id, message: "Late" }), /not queued/);
    const second = await workspace.createQuestion({ ...input, renderedText: "requirement" }, "panel");
    await workspace.report({ requestId: second.id, message: "Answer" });
    await writeFile(path.join(root, file), content + "New text.\r\n");
    await refreshPreview();
    await assert.rejects(workspace.createQuestion({ parentId: second.id, instruction: "Explain more." }, "panel"), /source changed since/);
    await assert.rejects(workspace.createEdit({ questionId: second.id, instruction: "Make clearer." }, "panel"), /source changed since/);
});
test("source-map fingerprint detects model and figure changes", async t => {
    const { workspace, root, input } = await fixture(t);
    await writeFile(path.join(root, "source", "Demo", "figure.drawio"), "<mxfile/>");
    await assert.rejects(workspace.selection(input), /stale/);
});
test("explicit publication consent and successful current render are required", async t => {
    const { workspace, input } = await fixture(t);
    await assert.rejects(workspace.agentOperation({ kind: "publish" }, "panel"), /consent/);
    const request = await workspace.createEdit({ ...input, replacement: "rule" }, "panel");
    await assert.rejects(workspace.agentOperation({ kind: "publish", confirm: true }, "panel"), /pending drafts/);
    await workspace.decide(request.id, true);
    await assert.rejects(workspace.agentOperation({ kind: "publish", confirm: true }, "panel"), /Build the preview/);
});
async function reviewFixture(t) {
    const data = await fixture(t);
    const { workspace, file, content } = data;
    const pr = { repo: "owner/repo", number: 9, id: "PR9", head: "commit-head", baseHead: "commit-base", base: "main", state: "open" };
    const calls = [], threads = [], conversation = [];
    workspace.review.github.pull = async () => ({ ...pr });
    workspace.command = async (_, [command, arg]) => {
        if (command === "branch") return "feature\n";
        if (command === "rev-parse") return `${pr.head}\n`;
        if (command === "show" && arg === `${pr.head}:${file}`) return content;
        throw new Error(`Unexpected Git argument ${command} ${arg}`);
    };
    workspace.pages = async endpoint => {
        assert.equal(endpoint, "repos/owner/repo/pulls/9/files");
        return [{ filename: file, status: "modified", additions: 1, patch: "@@ -1,4 +1,4 @@\n heading\n blank\n-old\n+changed\n end" }];
    };
    workspace.api = async (endpoint, body) => {
        if (endpoint === "user") return { login: "editor" };
        calls.push({ endpoint, body });
        if (endpoint.endsWith("/replies")) return { id: calls.length, user: { login: "editor" } };
        if (endpoint === "repos/owner/repo/pulls/9/comments") return { id: 302, user: { login: "editor" } };
        throw new Error(`Unexpected GitHub endpoint ${endpoint}`);
    };
    workspace.review.github.threads = async () => structuredClone(threads);
    workspace.review.github.discussion = async link => ({ pr: link, threads: await workspace.review.github.threads(), conversation, reviews: [] });
    return { ...data, desk: workspace.review, pr, calls, threads, conversation };
}

test("a checkout's PR follows new and previously reviewed specs without sharing drafts or overriding other links", async t => {
    const { workspace, desk, make, pr, root, calls } = await reviewFixture(t);
    workspace.specs.push({ name: "Second" }, { name: "Third" });
    await desk.saveDraft(await make("requirement"));
    desk.record("Second").preferences = { sort: "newest" };
    await desk.link("Demo");
    assert.equal(desk.snapshot("Second").pr?.id, pr.id);
    assert.equal(desk.snapshot("Third").pr?.id, pr.id);
    assert.equal(desk.snapshot("Second").preferences.sort, "newest");
    assert.deepEqual(desk.snapshot("Second").drafts, []);
    assert.equal(desk.snapshot("Second").needsRefresh, true);
    assert.equal((await desk.refresh("Second")).needsRefresh, false);
    assert.equal(desk.snapshot("Demo").drafts.length, 1);
    assert.deepEqual(calls, []);

    const state = JSON.parse(await readFile(workspace.stateFile, "utf8"));
    state.reviews.Second.pr = null;
    delete state.reviews.Third;
    const reopen = () => new ReviewWorkspace(root, workspace.branch, workspace.send, workspace.specs,
        workspace.stateFile, structuredClone(state)).review;
    assert.equal(reopen().snapshot("Second").pr?.id, pr.id, "legacy stores can have unlinked records");
    state.reviews.Second.pr = { ...pr, id: "PR10", number: 10 };
    const mixed = reopen();
    assert.equal(mixed.snapshot("Demo").pr.id, pr.id);
    assert.equal(mixed.snapshot("Second").pr.id, "PR10");
    assert.equal(mixed.snapshot("Third").pr, null, "never guess between different PRs");
});

test("a multi-document Publisher build uses the selected spec's declared STS and keeps companion inputs", async t => {
    const { workspace, desk, pr, root } = await reviewFixture(t);
    const spec = "WoT-PubSub", base = "b".repeat(40);
    Object.assign(pr, { base: "release", baseHead: base });
    workspace.specs.push({ name: spec });
    const folder = path.join(root, "source", spec);
    await mkdir(folder);
    const manifest = path.join(folder, "manifest.json");
    await writeFile(manifest, JSON.stringify({ output: { sts: "artifacts/OPC-10100-2.xml" } }));
    await desk.link(spec);
    const before = workspace.command, checked = [];
    let includeSelected = true;
    workspace.command = async (program, args) => {
        if (program === "git" && args[0] === "cat-file") { checked.push(args.at(-1)); return ""; }
        if (program !== "dotnet") return before(program, args);
        assert.equal(args[args.indexOf("--spec") + 1], spec);
        const out = args[args.indexOf("--out") + 1];
        if (args[1] === "build") {
            await mkdir(out);
            await writeFile(path.join(out, "OPC-10101-4.xml"), "companion");
            if (includeSelected) await writeFile(path.join(out, "OPC-10100-2.xml"), "selected");
        } else {
            assert.equal(args[args.indexOf("--baseline-tag") + 1], base);
            assert.equal(await readFile(path.join(args[args.indexOf("--in") + 1], "OPC-10101-4.xml"), "utf8"), "companion");
            await mkdir(path.join(out, spec), { recursive: true });
            await writeFile(path.join(out, spec, "diff.html"), "selected redline");
        }
        return "";
    };
    const comparison = await workspace.buildBaseDiff(spec);
    assert.equal(comparison.relative, "WoT-PubSub/diff.html");
    assert.deepEqual(checked, [`${base}^{commit}`, `${base}:artifacts/OPC-10100-2.xml`]);
    includeSelected = false;
    await assert.rejects(workspace.buildBaseDiff(spec), /WoT-PubSub.*OPC-10100-2\.xml/);
    assert.equal(checked.length, 3, "the companion is not the selected document even if it is the only XML");
    includeSelected = true;
    await writeFile(manifest, "{}");
    await assert.rejects(workspace.buildBaseDiff(spec), /output\.sts/);
});

test("comment capture and restaging are local; a re-anchor keeps the original audit range", async t => {
    const { desk, make, workspace, sends, calls, refreshPreview, file, root, content } = await reviewFixture(t);
    const first = await desk.saveDraft(await make("requirement"));
    const generated = await desk.saveDraft(await make("Generated", { element: "sec_2" }));
    assert.equal(first.suggest, true);
    assert.equal(generated.suggest, false);
    assert.equal(desk.snapshot("Demo").drafts[1].anchor.confidence, "generated");
    const original = desk.snapshot("Demo").drafts[0].anchor;
    await writeFile(path.join(root, file), `\r\n${content}`);
    await assert.rejects(desk.saveDraft(await make("requirement")), /stale/);
    await refreshPreview();
    await desk.updateDraft({ ...await make("requirement"), id: first.id, action: "reanchor" });
    await desk.stageAll("Demo");
    const persisted = JSON.parse(await readFile(workspace.stateFile, "utf8"));
    assert.equal(persisted.reviews.Demo.drafts[0].anchor.line, original.line + 1);
    assert.equal(persisted.reviews.Demo.drafts[0].originalAnchor.line, original.line);
    assert.deepEqual(persisted.reviews.Demo.drafts.map(item => item.state), ["staged", "staged"]);
    assert.deepEqual([sends.length, calls.length], [0, 0]);
});

test("a stale state writer cannot overwrite a draft saved by another process", async t => {
    const { workspace, desk, make } = await reviewFixture(t);
    const stale = new ReviewWorkspace(workspace.root, "feature", workspace.send, workspace.specs, workspace.stateFile, structuredClone(workspace.state));
    const item = await desk.saveDraft(await make("requirement"));
    await assert.rejects(stale.save(), /Another process changed/);
    assert.equal(JSON.parse(await readFile(workspace.stateFile, "utf8")).reviews.Demo.drafts[0].id, item.id);
});

test("migrating v1 preserves its draft and undo state and the previous version's file", async t => {
    const { workspace, root } = await fixture(t);
    const old = { version: 1, requests: [{ id: "p1", kind: "edit", status: "accepted" }], accepted: [{ id: "p1", before: "previous" }] };
    const raw = JSON.stringify(old);
    await writeFile(path.join(root, "state.json"), raw);
    const migrated = await ReviewWorkspace.openStore(root, workspace.branch, workspace.send, workspace.specs, root);
    assert.deepEqual(migrated.state.requests, old.requests);
    assert.deepEqual(migrated.state.accepted, old.accepted);
    assert.equal(await readFile(path.join(root, "state.json"), "utf8"), raw);
    assert.equal(JSON.parse(await readFile(migrated.stateFile, "utf8")).version, 2);
    await writeFile(migrated.stateFile, `{"version":2,"requests":[],"accepted":[],"reviews":{"Demo":{}}}`);
    await assert.rejects(ReviewWorkspace.openStore(root, workspace.branch, workspace.send, workspace.specs, root), /corrupt review state/);
});

test("auto-link prefers a session PR and never replaces a saved link", async t => {
    const { workspace, desk, pr } = await reviewFixture(t);
    const url = "https://github.com/owner/repo/pull/9";
    workspace.matchingPRs = async () => assert.fail("Do not discover over a session or saved PR");
    desk.github.pull = async target => {
        assert.equal(target, url);
        return { ...pr, url };
    };
    const result = await desk.autoLink("Demo", async () => url);
    assert.equal(result.pr.relation, "matched");
    assert.equal((await desk.autoLink("Demo", () => assert.fail("Already linked"))).pr.id, pr.id);
});

test("automatic discovery prefers matching branches, asks on ambiguity and only guesses an alias by exact SHA", async t => {
    const { workspace, make, sends } = await fixture(t);
    const spec = "Demo", desk = workspace.review, local = "a".repeat(40), other = "b".repeat(40);
    const pull = (number, ref, sha, repo = "owner/repo") => ({
        number, node_id: `pr${number}`, title: `Topic ${number}`, state: "open", html_url: `https://github.com/owner/repo/pull/${number}`,
        head: { sha, ref, repo: { full_name: repo } },
        base: { sha: "c".repeat(40), ref: "release", repo: { full_name: "owner/repo" } },
    });
    let available = [], lookups = 0;
    workspace.github = async () => "owner/repo";
    workspace.command = async (program, args) => {
        assert.equal(program, "git");
        if (args[0] === "branch") return "feature";
        if (args[0] === "rev-parse") return local;
        if (args[0] === "for-each-ref") return "refs/heads/feature\t\t\n";
        assert.fail("Discovery must not modify Git");
    };
    workspace.pages = async route => {
        assert(!route.includes(local));
        return route.includes("&head=") ? available.filter(pr => pr.head.ref === "feature") : available;
    };
    workspace.api = async (endpoint, body) => {
        assert.equal(body, undefined);
        lookups++;
        return available.find(pr => endpoint === `repos/owner/repo/pulls/${pr.number}`);
    };
    const draft = await desk.saveDraft(await make("requirement"));
    assert.equal((await desk.autoLink(spec)).pr, null);
    available = [pull(1, "feature", other), pull(2, "feature", local), pull(3, "feature", local, "other/repo")];
    assert.deepEqual((await desk.autoLink(spec)).choices.map(choice => choice.number), [1, 2]);
    assert.equal(lookups, 0);
    assert.equal(desk.snapshot(spec).pr, null);
    available = [pull(4, "different", other), pull(5, "topic", local)];
    const linked = await desk.autoLink(spec);
    assert.equal(linked.pr.number, 5);
    assert.equal(linked.pr.readOnly, true);
    assert.equal(desk.snapshot(spec).drafts[0].id, draft.id);
    assert.equal(sends.length, 0);
});

test("a local alias tracking the origin PR branch links even when the remote commit isn't available yet", async t => {
    const { workspace } = await fixture(t, "local-worktree");
    const command = workspace.command;
    workspace.command = async (program, args) => {
        if (args[0] === "for-each-ref") return "refs/heads/local-worktree\torigin\trefs/heads/user/topic\n";
        if (args[0] === "remote") return "https://github.com/owner/repo.git";
        return command(program, args);
    };
    const pr = { number: 7, node_id: "PR7", state: "open", head: { sha: "remote", ref: "user/topic", repo: { full_name: "owner/repo" } },
        base: { sha: "base", ref: "main", repo: { full_name: "owner/repo" } } };
    workspace.pages = async endpoint => endpoint.endsWith("owner%3Auser%2Ftopic") ? [pr] : [];
    workspace.api = async endpoint => {
        assert.equal(endpoint, "repos/owner/repo/pulls/7");
        return pr;
    };
    const linked = await workspace.review.autoLink("Demo");
    assert.equal(linked.pr.number, 7);
    assert.equal(linked.pr.readOnly, true);
    assert.equal(linked.pr.relation, "unknown");
});

test("out-of-sync branch reviews keep local work and require a verified match before GitHub writes", async t => {
    const { workspace, desk, pr, threads, make, file, calls, sends, content } = await reviewFixture(t);
    const spec = "Demo", checkout = "a".repeat(40);
    Object.assign(pr, { head: "b".repeat(40), headRef: workspace.branch, headRepo: pr.repo });
    const command = workspace.command;
    let head = checkout, counts = "0\t3";
    workspace.command = async (program, args) => {
        if (args[0] === "rev-parse") return head;
        if (args[0] === "--no-lazy-fetch") {
            assert.deepEqual(args, ["--no-lazy-fetch", "rev-list", "--left-right", "--count", `${checkout}...${pr.head}`, "--"]);
            if (!counts) throw Object.assign(new Error("Missing object"), { code: 128 });
            return counts;
        }
        return command(program, args);
    };
    workspace.matchingPRs = async () => [pr];
    const draft = await desk.saveDraft(await make("requirement"));
    threads.push({ id: "thread", rootId: 7, path: file, line: 3, side: "RIGHT", body: "Check", replies: [] });
    assert.equal((await desk.autoLink(spec)).pr.relation, "behind");
    for (const [value, relation] of [["0\t3", "behind"], ["1\t0", "ahead"], ["2\t1", "diverged"], ["", "unknown"]]) {
        counts = value;
        const snapshot = await desk.refresh(spec);
        assert.equal(snapshot.pr.relation, relation);
        assert.equal(snapshot.pr.readOnly, true);
        assert.equal(snapshot.threads[0].placement, null);
        assert.equal(snapshot.drafts[0].id, draft.id);
    }
    await assert.rejects(desk.submission(spec), /matching head/);
    await assert.rejects(desk.reply({ spec, key: "github:thread", confirm: true, revision: revision(pr), body: "Done" }), /matching head/);
    await assert.rejects(desk.resolve({ spec, key: "github:thread", resolved: true, confirm: true, revision: revision(pr) }), /matching head/);
    await assert.rejects(desk.notePreview(spec, draft.id), /matching head/);
    assert.deepEqual(calls, []);
    const input = { kind: "sync-pr", spec, checkoutHead: head, revision: revision(pr), prId: pr.id, confirm: true };
    await assert.rejects(workspace.agentOperation({ ...input, confirm: false }, "panel"), /Confirm/);
    await assert.rejects(workspace.agentOperation({ ...input, revision: "outdated" }, "panel"), /changed/);
    assert.equal(sends.length, 0);
    const first = await workspace.agentOperation(input, "panel");
    assert.equal(desk.snapshot(spec).syncPending, true);
    assert.equal(sends[0].mode, "enqueue");
    assert.match(sends[0].prompt, /Only fast-forward.*clean and strictly behind/);
    assert.match(sends[0].prompt, /ask the user before any reconciliation/);
    assert.match(sends[0].prompt, /instanceId "panel"/);
    await assert.rejects(workspace.agentOperation(input, "panel"), /already queued/);
    assert.equal((await workspace.report({ requestId: first.id, message: "Claimed success" })).status, "failed");
    const second = await workspace.agentOperation(input, "panel");
    head = pr.head;
    assert.equal((await workspace.report({ requestId: second.id, message: "Fast-forwarded" })).status, "completed");
    const matched = await desk.refresh(spec);
    assert.equal(matched.pr.relation, "matched");
    assert(!matched.pr.readOnly);
    assert.equal(matched.threads[0].placement.line, 3);
    assert.equal(matched.drafts[0].id, draft.id);
    assert.equal(await workspace.source(file), content);
    head = checkout;
    await assert.rejects(desk.submission(spec), /matching head/);
});

test("PR branch aliases link across revisions and refresh discussion without enabling writes", async t => {
    const { workspace, file, content, refreshPreview, input, make } = await fixture(t, "isolated-review");
    const { review: desk } = workspace, spec = "Demo", target = { repo: "upstream/spec", pr: 9 };
    const live = { number: 9, node_id: "PR9", state: "open", html_url: "https://github.com/upstream/spec/pull/9",
        head: { sha: "live-head", ref: "topic", repo: { full_name: "owner/spec" } },
        base: { sha: "base-head", ref: "main", repo: { full_name: "upstream/spec" } } };
    let origin = "owner/spec", head = live.head.sha, discussions = 0;
    const command = workspace.command;
    workspace.command = async (program, args) => {
        if (program === "git" && args.join(" ") === "remote get-url origin") return `https://github.com/${origin}.git\n`;
        if (program === "git" && args.join(" ") === "rev-parse HEAD") return `${head}\n`;
        if (program === "git" && args.join(" ") === `show live-head:${file}`) return content;
        return command(program, args);
    };
    workspace.api = async (endpoint, body) => {
        assert.equal(endpoint, "repos/upstream/spec/pulls/9");
        assert.equal(body, undefined, "Never write to GitHub from the alias");
        return structuredClone(live);
    };
    desk.github.discussion = async pr => {
        discussions++;
        return { pr, threads: [{ id: "thread", rootId: 7, body: "Existing comment", replies: [], path: file, line: 3, side: "RIGHT" }],
            conversation: [], reviews: [] };
    };
    head = "another-commit";
    const linked = await desk.link(spec, target);
    assert.equal(linked.pr.readOnly, true);
    assert.equal(linked.pr.checkoutHead, head);
    assert.equal(linked.pr.relation, "unknown");
    head = live.head.sha;
    assert.equal((await desk.link(spec, target)).pr.readOnly, true);
    const view = await desk.refresh(spec);
    assert.equal(view.stale, null);
    assert.equal(view.pr.readOnly, true);
    assert.equal(view.threads[0].placement.line, 3);
    assert.equal(discussions, 1);
    const revision = "live-head:base-head";
    await assert.rejects(desk.submission(spec), /head repository or branch/);
    await assert.rejects(desk.reply({ spec, key: "github:thread", body: "Reply", confirm: true, revision }), /head repository or branch/);
    await assert.rejects(desk.resolve({ spec, key: "github:thread", resolved: true, confirm: true, revision }), /head repository or branch/);
    const edit = await workspace.createEdit({ ...input, replacement: "rule" }, "panel");
    await workspace.decide(edit.id, true);
    await refreshPreview();
    await assert.rejects(workspace.agentOperation({ kind: "publish", confirm: true }, "panel"), /head repository or branch/);

    live.head.sha = "advanced-pr-head";
    const advanced = await desk.refresh(spec);
    assert.equal(advanced.stale, null);
    assert.equal(advanced.pr.checkoutHead, "live-head");
    assert.equal(advanced.pr.head, "advanced-pr-head");
    assert.equal(advanced.threads[0].placement, null);
    assert.equal((await desk.discover(spec)).pr.readOnly, true);
    assert.equal(discussions, 2);

    await desk.saveDraft(await make("Another line"));
    const api = workspace.api;
    workspace.api = async () => assert.fail("A local-only batch must not contact GitHub");
    await assert.rejects(desk.startBatch({ spec, keys: ["github:thread"], localOnly: true }, "panel"), /no longer eligible/);
    const { id } = await desk.startBatch({ spec, all: true, localOnly: true }, "panel");
    const batch = await desk.readBatch(id);
    assert.equal(batch.revision, null);
    const [item] = batch.items;
    assert.equal(batch.items.length, 1);
    assert.match(item.key, /^local:/);
    await desk.reportBatch({ batchId: id, attempt: batch.attempt, itemId: item.itemId, outcome: "edit", replacement: "Next line", body: "Updated wording." });
    await desk.applyBatch({ id, items: [item.itemId], confirm: true });
    await assert.rejects(desk.readyReplies(id), /not GitHub replies/);
    assert.equal(await workspace.source(file), content.replace("requirement", "rule").replace("Another line", "Next line"));
    workspace.api = api;

    origin = "different/spec";
    assert.match((await desk.refresh(spec)).stale, /head repository or branch/);
    origin = "owner/spec";
    live.state = "closed";
    delete live.head.repo;
    assert.match((await desk.refresh(spec)).stale, /head repository or branch/);
    live.state = "open";
    live.head.repo = { full_name: origin };
    live.base.ref = "different-base";
    assert.match((await desk.refresh(spec)).stale, /identity or base branch changed/);
    live.base.ref = "main";
    live.node_id = "other-PR";
    assert.match((await desk.refresh(spec)).stale, /identity or base branch changed/);
    assert.equal(discussions, 2);

    live.node_id = "PR9";
    const discussion = desk.github.discussion;
    desk.github.discussion = async pr => {
        const result = await discussion(pr);
        live.head.sha = "moved-during-refresh";
        return result;
    };
    const interrupted = await desk.refresh(spec);
    assert.match(interrupted.stale, /PR changed during refresh/);
    assert.equal(interrupted.threads[0].id, "thread", "A refresh invalidated mid-flight retains the last verified discussion");
    assert.equal(interrupted.pr.head, "advanced-pr-head");
});

test("slow GitHub refresh does not block saving and a transient failure keeps prior thread history", async t => {
    const { desk, make, pr, threads } = await reviewFixture(t);
    threads.push({ id: "known", body: "Existing comment", replies: [] });
    await desk.link("Demo");
    await desk.refresh("Demo");
    const { promise, reject } = Promise.withResolvers();
    desk.github.discussion = async () => promise;
    const pending = desk.refresh("Demo");
    try { await desk.saveDraft(await make("requirement")); }
    finally { reject(new Error("GitHub temporarily unavailable")); }
    const view = await pending;
    assert.equal(view.threads[0].id, "known");
    assert.match(view.stale, /temporarily unavailable/);
    assert.equal(view.pr.head, pr.head);
    assert.equal(view.drafts.length, 1);
});

test("staged comments have a verified PR coordinate and can reconcile one lost response without duplicates", async t => {
    const { desk, make, workspace, pr, threads, calls } = await reviewFixture(t);
    const postable = await desk.saveDraft(await make("requirement"));
    const unchanged = await desk.saveDraft(await make("Another line."));
    await desk.stageAll("Demo");
    await assert.rejects(desk.submission("Demo"), /Link an open/);
    await desk.link("Demo", pr.url);
    const plan = await desk.submission("Demo");
    assert.equal(plan.entries.find(item => item.id === postable.id).line, 3);
    assert.match(plan.entries.find(item => item.id === unchanged.id).reason, /verified added line/);
    const params = { spec: "Demo", single: postable.id, viewer: plan.viewer, revision: revision(pr), entries: plan.entries.filter(item => !item.reason).map(item => [item.id, item.body, item.path, item.line]) };
    await assert.rejects(desk.submit(params), /Confirm/);
    const api = workspace.api;
    workspace.api = async (endpoint, body) => {
        if (endpoint !== "repos/owner/repo/pulls/9/comments") return api(endpoint, body);
        calls.push({ endpoint, body });
        threads.push({ id: "thread-302", rootId: 302, path: body.path, line: body.line, side: "RIGHT", author: "editor",
            marker: body.body.match(/opc-review:([\w-]+)/)[1], replies: [], body: plan.entries[0].body });
        throw new Error("Connection interrupted");
    };
    await assert.rejects(desk.submit({ ...params, confirm: true }), /could not be verified/);
    await assert.rejects(desk.submit({ ...params, confirm: true }), /proposed review changed/);
    const current = await desk.refresh("Demo");
    assert.equal(current.drafts[0].remote.thread, "thread-302");
    assert.equal(current.drafts[0].state, "posted");
    assert.equal(current.drafts[1].state, "staged");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.commit_id, pr.head);
});

test("bulk review uses pinned COMMENT coordinates, remains opt-in, and restages a rejected review", async t => {
    const { desk, make, pr, workspace, file } = await reviewFixture(t);
    const a = await desk.saveDraft(await make("requirement"));
    const b = await desk.saveDraft(await make("bold"));
    await desk.link("Demo"); await desk.stageAll("Demo");
    const plan = await desk.submission("Demo");
    const input = { spec: "Demo", viewer: plan.viewer, revision: revision(pr), confirm: true,
        entries: plan.entries.map(item => [item.id, item.body, item.path, item.line]) };
    desk.github.bulkEnabled = false;
    await assert.rejects(desk.submit(input), /disabled/);
    desk.github.bulkEnabled = true;
    const api = workspace.api;
    let captured;
    workspace.api = async (endpoint, body) => {
        if (endpoint !== "graphql") return api(endpoint, body);
        captured = body.variables.input;
        throw new Error("Invalid position (HTTP 422)");
    };
    await assert.rejects(desk.submit(input), /rejected/);
    assert.deepEqual(desk.snapshot("Demo").drafts.map(item => [item.id, item.state]), [[a.id, "staged"], [b.id, "staged"]]);
    assert.equal(captured.event, "COMMENT"); assert.equal(captured.commitOID, pr.head);
    assert.deepEqual(captured.threads.map(({ path, line, side }) => [path, line, side]), [[file, 3, "RIGHT"], [file, 3, "RIGHT"]]);
});

test("the paginated GraphQL adapter retains root identity and permission flags", async t => {
    const { desk, workspace, pr } = await reviewFixture(t);
    delete desk.github.threads;
    workspace.api = async (_, { variables: { id, cursor } }) => {
        const node = (id, body) => ({ id: `c${id}`, databaseId: id, body, author: { login: "editor" } });
        if (id === "T1") return { data: { node: { comments: { nodes: [node(2, `Reply\n\n${marker("write-a")}`)], pageInfo: { hasNextPage: false } } } } };
        if (cursor) return { data: { node: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } } } } };
        return { data: { node: { reviewThreads: { nodes: [{
            id: "T1", isOutdated: true, isResolved: true, viewerCanUnresolve: true,
            comments: { nodes: [node(1, "Root")], pageInfo: { hasNextPage: true, endCursor: "c1" } },
        }], pageInfo: { hasNextPage: true, endCursor: "next" } } } } };
    };
    const [thread] = await desk.github.threads(pr);
    assert.deepEqual([thread.id, thread.rootId, thread.outdated, thread.resolved, thread.canUnresolve], ["T1", 1, true, true, true]);
    assert.deepEqual([thread.replies[0].body, thread.replies[0].marker], ["Reply", "write-a"]);
});

test("local batches address all or selected drafts and apply only on approval without GitHub", async t => {
    const { workspace, root, file, content, sends, make } = await fixture(t, "main");
    const { review: desk } = workspace;
    const unexpected = [];
    const reject = (...args) => { unexpected.push(args); assert.fail(`Unexpected operation ${args[0]}`); };
    workspace.github = workspace.api = workspace.pages = reject;
    workspace.command = async (program, args) => {
        if (program === "git" && args.join(" ") === "branch --show-current") return "main\n";
        if (program === "git" && args.join(" ") === "rev-parse HEAD") return "default-branch-head\n";
        return reject(program, args);
    };
    const spec = "Demo";
    const first = await desk.saveDraft(await make("requirement"));
    const second = await desk.saveDraft(await make("Another line"));
    const closed = await desk.saveDraft(await make("bold"));
    const key = draft => `local:${draft.id}`;
    await desk.updateDraft({ spec, id: second.id, action: "stage" });
    await desk.resolve({ spec, key: key(closed), resolved: true });
    const before = desk.snapshot(spec).drafts;
    await assert.rejects(desk.startBatch({ spec, keys: [key(first), "github:other"] }, "panel"), /no longer eligible/);
    assert.equal(sends.length, 0);

    const all = await desk.startBatch({ spec, all: true }, "panel");
    const allJob = await desk.readBatch(all.id);
    assert.deepEqual(allJob.items.map(item => item.key), [key(first), key(second)]);
    await desk.cancelBatch(all.id);
    const { id } = await desk.startBatch({ spec, keys: [key(first)], revision: null }, "panel");
    const job = await desk.readBatch(id);
    assert.equal(sends.length, 2);
    assert.equal(sends[1].mode, "enqueue");
    assert.deepEqual(job.items.map(item => [item.key, item.threadId]), [[key(first), undefined]]);
    const [{ itemId }] = job.items;
    await desk.reportBatch({ batchId: id, attempt: job.attempt, itemId, outcome: "edit", replacement: "rule", body: "Clarified the wording." });
    assert.equal(await workspace.source(file), content);

    const raw = await readFile(workspace.stateFile, "utf8");
    const reopened = new ReviewWorkspace(root, workspace.branch, workspace.send, workspace.specs, workspace.stateFile, JSON.parse(raw), digest(raw));
    reopened.command = workspace.command;
    reopened.github = reopened.api = reopened.pages = reject;
    const [proposal] = reopened.review.snapshot(spec).batches.find(batch => batch.id === id).items;
    assert.deepEqual([proposal.source.original, proposal.replacement, proposal.body], ["requirement", "rule", "Clarified the wording."]);
    await assert.rejects(reopened.review.applyBatch({ id, items: [itemId] }), /Confirm applying/);
    await reopened.review.applyBatch({ id, items: [itemId], confirm: true });
    await assert.rejects(reopened.review.sendReplies({ id, entries: [{ id: itemId, body: proposal.body }], confirm: true }), /not GitHub replies/);
    assert.equal(await reopened.source(file), content.replace("requirement", "rule"));
    const snapshot = reopened.review.snapshot(spec);
    assert.equal(snapshot.pr, null);
    assert.deepEqual(snapshot.drafts, before);
    assert.equal(snapshot.batches.find(batch => batch.id === id).state, "applied");
    assert.deepEqual(unexpected, []);
});

test("local batch apply rejects changed drafts, checkout HEAD, publication inputs and overlapping edits", async t => {
    const { workspace, root, file, content, make } = await fixture(t);
    const { review: desk } = workspace;
    const command = workspace.command;
    let head = "original";
    workspace.command = async (program, args) => program === "git" && args.join(" ") === "rev-parse HEAD" ? head : command(program, args);
    const spec = "Demo";
    const first = await desk.saveDraft(await make("requirement"));
    await desk.saveDraft(await make("requirement", { body: "Conflicting suggestion" }));
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const job = await desk.readBatch(id);
    for (const [index, item] of job.items.entries()) await desk.reportBatch({ batchId: id, attempt: job.attempt, itemId: item.itemId,
        outcome: "edit", body: "Draft reply", replacement: `change ${index}` });
    const apply = (...items) => desk.applyBatch({ id, items, confirm: true });
    const [a, b] = job.items.map(item => item.itemId);
    await assert.rejects(apply(a, b), /Overlapping/);
    head = "moved";
    await assert.rejects(apply(a), /checkout HEAD changed/);
    head = "original";
    const edit = body => desk.updateDraft({ spec, id: first.id, action: "edit", body });
    await edit("Updated request");
    await assert.rejects(apply(a), /thread changed/);
    await edit("Comment on requirement");
    const external = `${content}External edit.\r\n`;
    await writeFile(path.join(root, file), external);
    await assert.rejects(apply(a), /Publication inputs changed/);
    assert.equal(await workspace.source(file), external);
    await writeFile(path.join(root, file), content);
    await writeFile(path.join(root, "source", spec, "manifest.json"), '{"changed":true}');
    await assert.rejects(apply(a), /Publication inputs changed/);
    assert.equal(await workspace.source(file), content);
    assert.equal(desk.snapshot(spec).batches[0].state, "complete");
    assert.deepEqual(workspace.state.accepted, []);
});

test("applying one comment moves other anchors and preserves non-overlapping proposals through rebuild and undo", async t => {
    const { workspace, file, content, make, refreshPreview } = await fixture(t);
    const { review: desk } = workspace;
    const spec = "Demo";
    const first = await desk.saveDraft(await make("requirement"));
    const other = await desk.saveDraft(await make("Another line"));
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const batch = await desk.readBatch(id);
    const [a, b] = batch.items;
    for (const [item, replacement] of [[a, "specific\nrule"], [b, "Next line"]]) await desk.reportBatch({ batchId: id,
        attempt: batch.attempt, itemId: item.itemId, outcome: "edit", body: `Change ${item.quote}`, replacement });

    await desk.applyBatch({ id, items: [a.itemId], confirm: true });
    await refreshPreview();
    const updated = desk.snapshot(spec);
    const [edited, moved] = updated.drafts;
    assert.equal(edited.id, first.id);
    assert.equal(edited.anchor.currentQuote, "specific rule");
    assert.equal(edited.originalAnchor.quote, "requirement");
    assert.equal(moved.id, other.id);
    assert.equal(moved.anchor.line, moved.originalAnchor.line + 1);
    assert.equal(moved.anchor.sourceMapped, true);
    assert.equal(updated.batches[0].items[1].stale, false);

    await desk.applyBatch({ id, items: [b.itemId], confirm: true });
    const editedFirst = content.replace("requirement", "specific\r\nrule");
    assert.equal(await workspace.source(file), editedFirst.replace("Another line", "Next line"));
    await workspace.undo(); await refreshPreview();
    const undone = desk.snapshot(spec);
    assert.equal(await workspace.source(file), editedFirst);
    assert.equal(undone.drafts[1].anchor.line, moved.anchor.line);
    assert.deepEqual(undone.batches[0].items.map(item => Boolean(item.applied)), [true, false]);
    await workspace.undo(); await refreshPreview();
    assert.equal(desk.snapshot(spec).drafts[1].anchor.line, moved.originalAnchor.line);
    assert.equal(await workspace.source(file), content);
});

test("stale comments retain display provenance while live targets follow unique text, not ambiguous duplicates", async t => {
    const { workspace, make, file, content, root } = await fixture(t);
    const spec = "Demo", desk = workspace.review, page = workspace.previews.get(spec);
    page.sources = new Map([[file, content]]);
    page.head = "displayed-head";
    workspace.publications.set(spec, page);
    const input = await make("requirement");
    workspace.previews.clear();
    const moved = `New introduction.\r\n${content}`;
    await writeFile(path.join(root, file), moved);
    await desk.saveDraft(input, page);
    await assert.rejects(workspace.selection({ spec, anchor: input.element }), /Build the preview/);
    const original = desk.snapshot(spec, page).drafts[0].originalAnchor;
    assert.deepEqual([original.head, original.line, original.quote], ["displayed-head", 3, "requirement"]);
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const { source } = (await desk.readBatch(id)).items[0];
    assert.deepEqual([source.line, source.sourceHash, source.original], [4, digest(moved), "requirement"]);
    await desk.cancelBatch(id);
    await writeFile(path.join(root, file), moved + "Another requirement.\r\n");
    const next = await desk.startBatch({ spec, all: true }, "panel");
    assert.equal((await desk.readBatch(next.id)).items[0].source, null);
    assert.deepEqual(desk.snapshot(spec, page).drafts[0].originalAnchor, original);
});

test("a diff addition uses the current paragraph to disambiguate a repeated quote, never the deleted side", async t => {
    const { workspace, file, make, content } = await fixture(t);
    const page = { base: "a".repeat(40), head: "displayed", fingerprint: await workspace.fingerprint("Demo"),
        sources: new Map([[file, content + "This requirement is clear.\r\n"]]) };
    const input = await make("requirement", { currentContext: "This requirement is clear.", side: "added" });
    const anchor = await workspace.review.anchor(input, page);
    assert.equal(anchor.line, 5);
    for (const side of ["deleted", "mixed"])
        assert.equal((await workspace.review.anchor({ ...input, side }, page)).start, undefined);
    assert.equal((await workspace.review.anchor({ ...input, currentContext: "requirement" }, page)).start, undefined);
});

test("a panel keeps its rendered source when another panel rebuilds and a later build fails", async t => {
    const { workspace, root, file, content } = await fixture(t);
    const spec = "Demo", docs = path.join(root, "_work", "docs", spec);
    const command = workspace.command;
    let failure = false;
    workspace.command = async (program, args) => {
        if (program !== "dotnet") return command(program, args);
        if (failure) throw new Error("Publisher failed");
        const text = await workspace.source(file);
        const line = text.split("\n").findIndex(value => value.includes("requirement")) + 1;
        await writeFile(path.join(docs, "fixture.stsmap.json"), JSON.stringify({ schema: 1, map: { sec_1: { file, line } } }));
        await writeFile(path.join(docs, "index.html"), `<body>${text}</body>`);
        return "Rendered";
    };
    const a = await startServer(workspace, spec, "one"), b = await startServer(workspace, spec, "two");
    const post = async (server, action, input = {}) => {
        const url = new URL(server.url);
        const response = await fetch(new URL(`api/${action}`, url), { method: "POST",
            headers: { "Content-Type": "application/json", "Origin": url.origin, "X-Review-Key": url.pathname.split("/")[1] },
            body: JSON.stringify({ spec, ...input }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        return result;
    };
    try {
        const { page, fingerprint } = await post(a, "build");
        await writeFile(path.join(root, file), "New introduction.\r\n" + content);
        await post(b, "build");
        failure = true;
        await assert.rejects(post(a, "build"), /Publisher failed/);
        const selection = { page, fingerprint, element: "sec_1", quote: "requirement", body: "Keep reviewing." };
        await assert.rejects(post(b, "thread-create", selection), /no longer available/);
        await post(a, "thread-create", selection);
        const { drafts } = await post(a, "review", { page });
        assert.equal(drafts[0].anchor.line, 3);
        const { id } = await post(a, "batch-start", { all: true });
        assert.equal((await workspace.review.readBatch(id)).items[0].source.line, 4);
    } finally { await Promise.all([a.close(), b.close()]); }
});

test("continuous mode handles local changes only, deduplicates outcomes and cancels late work", async t => {
    const { workspace, make, file, content, sends } = await fixture(t);
    const spec = "Demo", desk = workspace.review, record = desk.record(spec), work = desk.work;
    const page = workspace.previews.get(spec);
    page.sources = new Map([[file, content]]);
    workspace.publications.set(spec, page);
    record.pr = { state: "open", id: "linked" };
    desk.github.threads = async () => assert.fail("Automatic work must not fetch GitHub threads");
    const later = await make("Another line");
    await desk.saveDraft(await make("Scope"));
    await desk.saveDraft(await make("requirement"));
    await work.watch(spec, "panel", true);
    t.after(() => work.close("panel"));
    await assert.rejects(work.watch(spec, "other", true), /another panel/);
    const job = await desk.readBatch(record.batches[0].id);
    assert.equal(job.revision, null);
    for (const [i, replacement] of ["Applicability", "rule"].entries())
        await desk.reportBatch({ batchId: job.id, attempt: job.attempt, itemId: job.items[i].itemId, outcome: "edit", body: "Fixed", replacement });
    assert.equal(await workspace.source(file), content.replace("Scope", "Applicability").replace("requirement", "rule"));
    assert(record.drafts.every(item => item.resolved));
    assert.equal(sends.length, 1);
    await desk.saveDraft(later, page);
    await new Promise(resolve => setTimeout(resolve, 650));
    assert.equal(sends.length, 2);
    const next = await desk.readBatch(record.batches.at(-1).id);
    assert.equal(next.items[0].source.original, "Another line");
    await desk.reportBatch({ batchId: next.id, attempt: next.attempt, itemId: next.items[0].itemId, outcome: "blocked", body: "Needs decision" });
    await work.scan(spec, work.watches.get(spec));
    assert.equal(sends.length, 2);
    await desk.reply({ spec, key: next.items[0].key, body: "Clarification" });
    await work.scan(spec, work.watches.get(spec));
    const outdated = await desk.readBatch(record.batches.at(-1).id);
    await desk.reply({ spec, key: next.items[0].key, body: "New instructions" });
    await desk.reportBatch({ batchId: outdated.id, attempt: outdated.attempt, itemId: outdated.items[0].itemId,
        outcome: "edit", replacement: "Obsolete", body: "Earlier reply" });
    assert.equal(desk.bulkPlan(spec).changes.length, 0);
    await work.scan(spec, work.watches.get(spec));
    const last = await desk.readBatch(record.batches.at(-1).id);
    await work.watch(spec, "panel", false);
    await assert.rejects(desk.reportBatch({ batchId: last.id, attempt: last.attempt, itemId: last.items[0].itemId,
        outcome: "edit", replacement: "Late", body: "Late result" }), /no longer active/);
    assert.equal(record.drafts.at(-1).resolved, false);
    assert(!record.drafts.at(-1).fix);
    assert.match(await workspace.source(file), /Another line/);
});

test("automatic batches verify a marked rule and a structural change with a companion file", async t => {
    const { workspace, root, file, make } = await fixture(t);
    const spec = "Demo", guide = "docs/guide.md", desk = workspace.review;
    await mkdir(path.join(root, "docs"));
    await writeFile(path.join(root, guide), "See Scope.");
    const command = workspace.command;
    workspace.command = async (program, args) => args[0] === "--literal-pathspecs" && args.at(-1) === guide
        ? `100644 ${"a".repeat(40)} 0\t${guide}\0` : command(program, args);
    await desk.saveDraft(await make("Scope"));
    const rule = await desk.saveDraft(await make("requirement"));
    await desk.markRule({ spec, key: `local:${rule.id}`, marked: true });
    await desk.work.watch(spec, "panel", true);
    t.after(() => desk.work.close("panel"));
    const job = await desk.readBatch(desk.record(spec).batches[0].id);
    await desk.reportBatch({ batchId: job.id, attempt: job.attempt, itemId: job.items[0].itemId, outcome: "expanded",
        body: "Rename heading and reference", edits: [{ file, before: "Scope", after: "Applicability" },
            { file: guide, before: "Scope", after: "Applicability", relatedReason: "Same heading" }] });
    await desk.reportBatch({ batchId: job.id, attempt: job.attempt, itemId: job.items[1].itemId, outcome: "rule",
        body: "Apply rule", rule: sampleRule, edits: [{ file, before: "requirement", after: "obligation" }] });
    assert.equal(await readFile(path.join(root, guide), "utf8"), "See Applicability.", desk.work.status(spec).message);
    assert.match(await workspace.source(file), /obligation/);
    assert.equal((await readRules(root)).rules.get("RULE-001").title, sampleRule.title);
    assert.deepEqual(desk.snapshot(spec).drafts.map(entry => entry.resolved), [true, true]);
});

test("Apply all checks other local comments against actual writes and rejects unsupported or outdated evidence", async t => {
    const { workspace, file, make, sends } = await fixture(t);
    const spec = "Demo", desk = workspace.review;
    const shared = await desk.saveDraft(await make("requirement", { body: "Use obligation." }));
    const remaining = await desk.saveDraft(await make("requirement", { body: "Specify a subject too." }));
    const unrelated = await desk.saveDraft(await make("Another line"));
    await desk.stageChange({ spec, fingerprint: await workspace.fingerprint(spec), explanation: "Use obligation",
        edits: [{ file, before: "requirement", after: "obligation" }] });
    const result = await desk.applyAllChanges({ spec, token: desk.bulkPlan(spec).token, confirm: true }, "panel");
    assert.equal(sends.length, 1);
    assert.match(sends[0].prompt, /read_followup/);
    const query = { spec, id: result.followup };
    const context = await desk.work.read(query);
    assert.deepEqual(context.comments.map(entry => entry.key), [`local:${shared.id}`, `local:${remaining.id}`, `local:${unrelated.id}`]);
    await desk.reply({ spec, key: `local:${remaining.id}`, body: "And explain it." });
    const report = await desk.work.report({ ...query, repairs: [], covered: context.comments.map(comment => ({
        key: comment.key, evidence: [{ write: context.accepted[0].id, before: "requirement",
            after: comment.key === `local:${unrelated.id}` ? "invented" : "obligation" }],
        reason: "Replaced requirement with obligation in Scope.",
    })) });
    assert.equal(report.resolved, 1);
    assert.match(report.errors[0], /no longer eligible/);
    assert.match(report.errors[1], /Cite an accepted edit/);
    assert.deepEqual(desk.snapshot(spec).drafts.map(item => item.resolved), [true, false, false]);
    await assert.rejects(desk.work.report({ ...query, repairs: [], covered: [] }), /no longer active/);
    await workspace.undo();
    assert.equal(desk.snapshot(spec).drafts[0].resolved, false);
});

test("Apply all resolves duplicate proposals against the same accepted span and undo reopens both", async t => {
    const { workspace, make, sends } = await fixture(t);
    const spec = "Demo", desk = workspace.review;
    await desk.saveDraft(await make("requirement"));
    await desk.saveDraft(await make("requirement", { body: "Same correction here." }));
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const batch = await desk.readBatch(id);
    for (const item of batch.items)
        await desk.reportBatch({ batchId: id, attempt: batch.attempt, itemId: item.itemId, outcome: "edit", replacement: "rule", body: "Use rule" });
    const result = await desk.applyAllChanges({ spec, token: desk.bulkPlan(spec).token, confirm: true }, "panel");
    assert.equal(result.remaining, 0);
    assert.equal(sends.length, 1);
    assert.deepEqual(result.resolved, batch.items.map(item => item.key));
    assert.equal(workspace.state.accepted.length, 1);
    await workspace.undo();
    assert.deepEqual(desk.snapshot(spec).drafts.map(item => item.resolved), [false, false]);
    assert.equal(desk.bulkPlan(spec).changes.length, 2);
});

test("partial apply schedules one repair and preserves the first edit when rebasing a wider proposal", async t => {
    const { workspace, file, content, sends } = await fixture(t);
    const spec = "Demo", desk = workspace.review, fingerprint = await workspace.fingerprint(spec);
    for (const [before, after] of [["bold", "important"], ["**bold** requirement", "**bold** obligation"]])
        await desk.stageChange({ spec, fingerprint, explanation: "Edit text", edits: [{ file, before, after }] });
    const result = await desk.applyAllChanges({ spec, token: desk.bulkPlan(spec).token, confirm: true }, "panel");
    assert.equal(result.remaining, 1);
    assert.equal(sends.length, 1);
    assert.equal(sends[0].mode, "enqueue");
    const query = { spec, id: result.followup };
    const context = await desk.work.read(query);
    const [repair] = context.repairs;
    assert.deepEqual(repair.allowed, ["obligation"]);
    const report = await desk.work.report({ ...query, covered: [], repairs: [{ id: repair.id, replacements: repair.allowed, reason: "Preserve important." }] });
    assert.deepEqual(report, { applied: 1, resolved: 0, errors: [] });
    assert.equal(await workspace.source(file), content.replace("bold", "important").replace("requirement", "obligation"));
    assert.equal(desk.bulkPlan(spec).changes.length, 0);
    assert.equal(sends.length, 1);
});

test("competing replacements stay pending and cannot authorize a broader automatic repair", async t => {
    const { workspace, file, content, sends } = await fixture(t);
    const spec = "Demo", desk = workspace.review, fingerprint = await workspace.fingerprint(spec);
    for (const after of ["rule", "obligation"])
        await desk.stageChange({ spec, fingerprint, explanation: "Change", edits: [{ file, before: "requirement", after }] });
    const { followup: id } = await desk.applyAllChanges({ spec, token: desk.bulkPlan(spec).token, confirm: true }, "panel");
    const { repairs } = await desk.work.read({ spec, id });
    assert.match(repairs[0].blocked, /competes/);
    const result = await desk.work.report({ spec, id, covered: [], repairs: [{ id: repairs[0].id, replacements: ["unapproved"], reason: "Override" }] });
    assert.equal(result.applied, 0);
    assert.equal(desk.bulkPlan(spec).changes.length, 1);
    assert.equal(await workspace.source(file), content.replace("requirement", "rule"));
    assert.equal(sends.length, 1);
});

test("repair can handle an entirely stale set and never reapplies an undone edit", async t => {
    const { workspace, file, root, content } = await fixture(t);
    const spec = "Demo", desk = workspace.review, fingerprint = await workspace.fingerprint(spec);
    await desk.stageChange({ spec, fingerprint, explanation: "Clarify", edits: [{ file, before: "requirement", after: "obligation" }] });
    const external = "External introduction.\r\n" + content;
    await writeFile(path.join(root, file), external);
    const result = await desk.applyAllChanges({ spec, token: desk.bulkPlan(spec).token, confirm: true }, "panel");
    assert.equal(result.applied.length, 0);
    const query = { spec, id: result.followup };
    const { repairs } = await desk.work.read(query);
    const report = { ...query, covered: [], repairs: [{ id: repairs[0].id, replacements: repairs[0].allowed, reason: "Use the moved passage." }] };
    assert.equal((await desk.work.report(report)).applied, 1);
    assert.equal(await workspace.source(file), external.replace("requirement", "obligation"));
    await workspace.undo();
    await assert.rejects(desk.work.report(report), /no longer active/);
    assert.equal(await workspace.source(file), external);
});

test("larger proposals wait for ordinary edits and require individual approval", async t => {
    const { workspace, file, content, make, refreshPreview } = await fixture(t);
    const { review: desk } = workspace, spec = "Demo";
    await desk.saveDraft(await make("requirement"));
    await desk.saveDraft(await make("Scope"));
    await desk.saveDraft(await make("bold"));
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const job = await desk.readBatch(id);
    const [normal, heading, wider] = job.items.map(item => item.itemId);
    const report = (itemId, outcome, fields) => desk.reportBatch({ batchId: id, attempt: job.attempt, itemId, outcome, body: "Reviewed.", ...fields });
    await report(normal, "edit", { replacement: "rule" });
    await report(heading, "edit", { replacement: "Applicability" });
    await assert.rejects(report(wider, "expanded", { edits: [{ file: "source/Other/spec.md", before: "Another line.", after: "Moved line." }] }), /authored Markdown/);
    await report(wider, "expanded", { edits: [{ file, before: "Another line.", after: "A separate section." }] });
    assert.deepEqual(desk.snapshot(spec).batches[0].items.map(item => item.expanded), [false, true, true]);
    const apply = (items, confirmExpanded) => desk.applyBatch({ id, items, confirm: true, confirmExpanded });
    await assert.rejects(apply([heading], heading), /ordinary proposals/);
    await assert.rejects(apply([normal, wider], wider), /one larger change/);
    assert.equal(await workspace.source(file), content);

    await apply([normal]);
    const normalText = content.replace("requirement", "rule");
    assert.equal(await workspace.source(file), normalText);
    await refreshPreview();
    assert.equal(desk.snapshot(spec).batches[0].items[2].stale, false);
    await assert.rejects(apply([heading]), /one larger change/);
    await assert.rejects(apply([heading, wider], heading), /one larger change/);
    await apply([heading], heading);
    const withHeading = normalText.replace("Scope", "Applicability");
    assert.equal(await workspace.source(file), withHeading);
    await apply([wider], wider);
    assert.equal(await workspace.source(file), withHeading.replace("Another line.", "A separate section."));
    await workspace.undo();
    assert.equal(await workspace.source(file), withHeading);
});

test("bulk apply runs individual edits before complex ones and only resolves successful change threads", async t => {
    const { workspace, desk, pr, make, threads, file, content } = await reviewFixture(t);
    const spec = "Demo", headline = await desk.saveDraft(await make("Scope")), simple = await desk.saveDraft(await make("requirement"));
    const conflict = await desk.saveDraft(await make("requirement", { body: "Conflicting proposal." }));
    const unchanged = await desk.saveDraft(await make("Another", { body: "Reply only." }));
    threads.push({ id: "linked", rootId: 7, body: "Update the second line.", path: file, line: 4, side: "RIGHT", resolved: false, replies: [] });
    const preview = workspace.previews.get(spec);
    preview.map.sec_1.endLine = 3;
    preview.map.second = { file, line: 4, endLine: 4, generated: false };
    await desk.link(spec);
    const { id } = await desk.startBatch({ spec, all: true, revision: revision(pr) }, "panel");
    const job = await desk.readBatch(id);
    const byKey = new Map(job.items.map(item => [item.key, item.itemId]));
    const key = draft => `local:${draft.id}`;
    const report = (key, outcome, fields) => desk.reportBatch({ batchId: id, attempt: job.attempt, itemId: byKey.get(key),
        outcome, body: `Outcome for ${key}`, ...fields });
    await report(key(headline), "expanded", { edits: [{ file, before: "Scope", after: "Applicability" }] });
    await report(key(simple), "edit", { replacement: "rule" });
    await report(key(conflict), "edit", { replacement: "obligation" });
    await report(key(unchanged), "reply", {});
    await report("github:linked", "edit", { replacement: "Next line.\r\n" });
    const resolvable = [];
    desk.github.resolutionTarget = async (_pr, id) => ({ id, resolved: false, canResolve: true });
    desk.github.resolution = async ({ id }, resolved) => {
        resolvable.push(id);
        assert.equal(await workspace.source(file), content.replace("Scope", "Applicability").replace("requirement", "rule").replace("Another line.", "Next line."));
        return { resolved };
    };
    const { token } = desk.bulkPlan(spec);
    await assert.rejects(desk.applyAllChanges({ spec, token, confirm: false }), /Confirm/);
    await assert.rejects(desk.applyAllChanges({ spec, token: "wrong", confirm: true }), /changed/);
    assert.equal(await workspace.source(file), content);
    const result = await desk.applyAllChanges({ spec, token, confirm: true });
    assert.deepEqual(result.applied, [byKey.get(key(simple)), byKey.get("github:linked"), byKey.get(key(headline))]);
    assert.deepEqual(result.failed.map(item => item.id), [byKey.get(key(conflict))]);
    assert.deepEqual(result.resolved, [key(simple), "github:linked", key(headline)]);
    assert.deepEqual(resolvable, ["linked"]);
    assert.deepEqual(desk.snapshot(spec).drafts.map(item => item.resolved), [true, true, false, false]);
    assert.equal(result.remaining, 1);
});

test("agent suggestions stage without comments, accept independently, and reject stale ranges", async t => {
    const { workspace, file, content, refreshPreview, root } = await fixture(t);
    const { review: desk } = workspace, spec = "Demo";
    workspace.api = async () => assert.fail("Tracked suggestions must not call GitHub");
    const context = await desk.changeContext(spec);
    const stage = (before, after, fingerprint = context.fingerprint) => desk.stageChange({ spec, fingerprint,
        explanation: "Improve the wording.", edits: [{ file, before, after }] });
    await assert.rejects(stage("requirement", "rule", "old"), /publication changed/);
    const first = await stage("requirement", "rule");
    const second = await stage("Another line", "Next line");
    const conflict = await stage("requirement", "obligation");
    const rejected = await stage("bold", "strong");
    assert.equal(await workspace.source(file), content);
    assert.deepEqual(desk.snapshot(spec).drafts, []);
    assert.deepEqual(desk.snapshot(spec).batches, []);
    assert.deepEqual(desk.snapshot(spec).changes.map(item => item.id), [first.id, second.id, conflict.id, rejected.id]);
    const decide = (change, accept) => desk.decideChange({ id: change.id, batchId: change.id, accept });
    const revised = (change, version, replacement) => desk.decideChange({
        id: change.id, batchId: change.id, accept: true, version, replacements: [replacement],
    });
    const versionOf = change => desk.snapshot(spec).changes.find(item => item.id === change.id).version;
    await assert.rejects(revised(first, versionOf(second), "condition"), /proposal changed/);
    await assert.rejects(revised(first, versionOf(first), "requirement"), /must change its original text/);
    assert.equal(await workspace.source(file), content);
    await decide(rejected, false);
    await assert.rejects(decide(rejected, true), /no longer pending/);
    await revised(first, versionOf(first), "condition");
    await refreshPreview();
    assert.equal(desk.snapshot(spec).changes.find(change => change.id === conflict.id).stale, true);
    await assert.rejects(revised(conflict, versionOf(conflict), "duty"), /overlaps an applied edit/);
    await decide(second, true);
    assert.equal(await workspace.source(file), content.replace("requirement", "condition").replace("Another line", "Next line"));
    await writeFile(path.join(root, file), content + "external");
    await assert.rejects(desk.changeContext(spec), /Build the preview/);
});

test("a larger heading edit applies with an explicitly approved tracked guide update", async t => {
    const { workspace, root, file, content, make } = await fixture(t);
    const guide = "docs/Implementer Guide.md", original = "See [Scope](../source/Demo/spec.md#scope).\n";
    await mkdir(path.join(root, "docs"));
    await writeFile(path.join(root, guide), original);
    const command = workspace.command;
    workspace.command = async (program, args) => program === "git" && args[0] === "--literal-pathspecs" && args.at(-1) === guide
        ? `100644 ${"a".repeat(40)} 0\t${guide}\0` : command(program, args);
    const { review: desk } = workspace, spec = "Demo";
    const docEdit = { file, before: "## Scope {#sec-scope}", after: "## Applicability {#sec-scope}" };
    const guideEdit = { file: guide, relatedReason: "Update the GitHub heading link in the implementer guide.", before: "#scope", after: "#applicability" };
    await desk.saveDraft(await make("Scope"));
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const job = await desk.readBatch(id);
    assert.deepEqual(Object.keys(job.document.files), [file]);
    const [{ itemId }] = job.items;
    const report = edits => desk.reportBatch({ batchId: id, attempt: job.attempt, itemId, outcome: "expanded", body: "Rename the heading and update its link.", edits });
    await assert.rejects(report([guideEdit]), /must include an edit to the current publication/);
    await assert.rejects(report([docEdit, { ...guideEdit, before: "#gone" }]), /must match one range/);
    await report([docEdit, guideEdit]);
    const [proposal] = desk.snapshot(spec).batches[0].items;
    assert.equal(proposal.edits[1].relatedReason, guideEdit.relatedReason);
    const apply = confirmExpanded => desk.applyBatch({ id, items: [itemId], confirm: true, confirmExpanded });
    const [change] = desk.snapshot(spec).changes;
    const applyRevised = () => desk.decideChange({ id: itemId, batchId: id, accept: true, version: change.version,
        replacements: ["## Scope of application {#sec-scope}", "#scope-of-application"] });
    await assert.rejects(apply(undefined), /Approve one larger change by itself/);
    await writeFile(path.join(root, guide), `${original}External note.\n`);
    await assert.rejects(applyRevised(), /changed after the larger proposal was staged/);
    assert.equal(await workspace.source(file), content);
    assert.equal(await readFile(path.join(root, guide), "utf8"), `${original}External note.\n`);
    await writeFile(path.join(root, guide), original);
    await applyRevised();
    assert.equal(await workspace.source(file), content.replace(docEdit.before, "## Scope of application {#sec-scope}"));
    assert.equal(await readFile(path.join(root, guide), "utf8"), original.replace(guideEdit.before, "#scope-of-application"));
    await workspace.undo();
    assert.equal(await readFile(path.join(root, guide), "utf8"), original);
    await workspace.undo();
    assert.equal(await workspace.source(file), content);
});

test("related file scope rejects unsafe paths, other specs, and untracked or linked files", async t => {
    const { workspace, root } = await fixture(t);
    workspace.specs.push({ name: "Other", main: "source/Other/spec.md" });
    await mkdir(path.join(root, "docs"));
    await writeFile(path.join(root, "docs", "draft.md"), "Untracked");
    await symlink(path.join(root, "source", "Demo"), path.join(root, "docs", "alias"), "junction");
    workspace.command = async (_program, args) => args.at(-1) === "docs/alias/spec.md"
        ? `100644 ${"a".repeat(40)} 0\tdocs/alias/spec.md\0` : "";
    for (const file of ["../guide.md", "docs/../README.md", "docs\\guide.md", ".github/README.md",
        "docs/generated/guide.md", "rules.md", "docs/AGENTS.md", "source/Other/spec.md", "docs/Other/guide.md"]) {
        await assert.rejects(workspace.relatedSource("Demo", file), /authored Markdown|another specification/);
    }
    await assert.rejects(workspace.relatedSource("Demo", "docs/draft.md"), /tracked regular file/);
    await assert.rejects(workspace.relatedSource("Demo", "docs/alias/spec.md"), /symbolic links or junctions/);
    workspace.previews.get("Demo").map.generated = { file: "docs/published.md", generated: true };
    await assert.rejects(workspace.relatedSource("Demo", "docs/published.md"), /generated Markdown/);
});

test("a standalone canvas edit preserves pending comment proposals without trusting an outside edit", async t => {
    const { workspace, file, content, make, input, root, refreshPreview } = await fixture(t);
    const { review: desk } = workspace;
    const spec = "Demo", draft = await desk.saveDraft(await make("Another line"));
    const { id } = await desk.startBatch({ spec, keys: [`local:${draft.id}`] }, "panel");
    const batch = await desk.readBatch(id);
    const [{ itemId }] = batch.items;
    const standalone = await workspace.createEdit({ ...input, replacement: "first\nrule" }, "panel");
    await workspace.decide(standalone.id, true);
    await desk.reportBatch({ batchId: id, attempt: batch.attempt, itemId, outcome: "edit", body: "Next.", replacement: "Next line" });
    const accepted = content.replace("requirement", "first\r\nrule");
    await writeFile(path.join(root, file), `${accepted}External edit`);
    await refreshPreview();
    assert.equal(desk.snapshot(spec).batches[0].items[0].stale, true);
    await assert.rejects(desk.applyBatch({ id, items: [itemId], confirm: true }), /Publication inputs changed/);
    assert.equal(await workspace.source(file), `${accepted}External edit`);
});

test("saved questions, follow-ups and edits migrate to one private comment without staging it", async t => {
    const { workspace, root, input } = await fixture(t);
    const question = await workspace.createQuestion({ ...input, renderedText: "A bold requirement" }, "panel");
    await workspace.report({ requestId: question.id, message: "An answer." });
    const followup = await workspace.createQuestion({ parentId: question.id, instruction: "Why?" }, "panel");
    await workspace.report({ requestId: followup.id, message: "A reason." });
    const edit = await workspace.createEdit({ questionId: followup.id, instruction: "Clarify the reasoning" }, "panel");
    const state = structuredClone(workspace.state);
    for (const request of state.requests) delete request.commentId;
    state.reviews = {};
    await writeFile(path.join(root, "state-v2.json"), JSON.stringify(state));
    const reopened = await ReviewWorkspace.openStore(root, workspace.branch, workspace.send, workspace.specs, root);
    const snapshot = reopened.review.snapshot("Demo");
    assert.deepEqual(snapshot.drafts.map(draft => [draft.id, draft.conversation]), [[question.id, true]]);
    assert.deepEqual(snapshot.requests.map(request => [request.id, request.commentId, request.message]),
        [[question.id, question.id, "An answer."], [followup.id, question.id, "A reason."], [edit.id, question.id, undefined]]);
    await reopened.review.stageAll("Demo");
    assert.equal(reopened.review.snapshot("Demo").drafts[0].state, "draft");
    await assert.rejects(reopened.review.updateDraft({ spec: "Demo", id: question.id, action: "stage" }), /local-only/);
    await assert.rejects(reopened.review.notePreview("Demo", question.id), /not eligible/);
});

test("one batch freezes multiple threads and retries only a rejected reply; resolution stays manual", async t => {
    const { desk, pr, file, content, workspace, sends, threads, calls } = await reviewFixture(t);
    const roots = [31, 32, 33];
    threads.push(...roots.map(rootId => ({ id: `T${rootId}`, rootId, path: file, line: 3, side: "RIGHT",
        body: `Comment ${rootId}`, replies: [], resolved: rootId === 33, canResolve: true })));
    await desk.link("Demo");
    const batch = await desk.startBatch({ spec: "Demo", all: true, revision: revision(pr) }, "panel");
    assert.equal(sends.length, 1);
    threads.push({ ...threads[0], id: "T34", rootId: 34 });
    const job = await desk.readBatch(batch.id);
    assert.deepEqual(job.items.map(item => item.rootId), [31, 32]);
    for (const [index, item] of job.items.entries()) await desk.reportBatch({ batchId: job.id, attempt: job.attempt, itemId: item.itemId,
        outcome: "reply", body: `Response ${index}` });
    await assert.rejects(desk.reportBatch({ batchId: job.id, attempt: job.attempt, itemId: job.items[0].itemId, outcome: "reply", body: "Late" }), /no longer active/);
    const api = workspace.api;
    let fail = true;
    workspace.api = async (endpoint, body) => {
        if (endpoint.endsWith("/32/replies") && fail) { fail = false; throw new Error("Permission denied (HTTP 403)"); }
        return api(endpoint, body);
    };
    const ready = await desk.readyReplies(job.id);
    const params = { id: job.id, confirm: true, viewer: ready.viewer, revision: revision(pr) };
    const first = await desk.sendReplies({ ...params, entries: ready.entries });
    assert.deepEqual(first.map(item => item.state), ["posted", "failed"]);
    const retry = await desk.readyReplies(job.id);
    assert.equal(retry.entries.length, 1);
    await desk.sendReplies({ ...params, entries: retry.entries });
    assert.deepEqual(calls.map(call => call.endpoint), ["repos/owner/repo/pulls/9/comments/31/replies", "repos/owner/repo/pulls/9/comments/32/replies"]);
    assert.equal(await workspace.source(file), content);
    assert.equal(threads[0].resolved, false);
    desk.github.resolutionTarget = async (_pr, id) => ({ ...threads.find(item => item.id === id) });
    desk.github.resolution = async (thread, resolved) => {
        threads.find(item => item.id === thread.id).resolved = resolved;
        return { resolved, canResolve: !resolved, canUnresolve: resolved };
    };
    await desk.resolve({ spec: "Demo", key: "github:T31", resolved: true, confirm: true, revision: revision(pr) });
    assert.equal((await desk.refresh("Demo")).threads[0].resolved, true);
});

test("targeted resolution checks ownership and ignores a pre-mutation refresh", async t => {
    const { desk, pr, workspace, threads } = await reviewFixture(t);
    const spec = "Demo", id = "target";
    threads.push({ id, body: "Review comment", replies: [], resolved: false, canResolve: true });
    await desk.link(spec);
    await desk.refresh(spec);
    const release = Promise.withResolvers(), reading = Promise.withResolvers();
    const discussion = desk.github.discussion;
    desk.github.discussion = async link => {
        const old = await discussion(link);
        reading.resolve();
        await release.promise;
        return old;
    };
    const states = [], parent = { id: "another-pr" };
    workspace.api = async (endpoint, { query, variables }) => {
        assert.equal(endpoint, "graphql");
        assert.equal(variables.id, id);
        if (query.startsWith("query")) return { data: { node: { id, pullRequest: parent,
            isResolved: false, viewerCanResolve: true, comments: { nodes: [{}] } } } };
        assert.match(query, /resolveReviewThread/);
        states.push(true);
        return { data: { resolveReviewThread: { thread: { id, isResolved: true, viewerCanResolve: false, viewerCanUnresolve: true } } } };
    };
    const resolve = () => desk.resolve({ spec, key: `github:${id}`, resolved: true, confirm: true, revision: revision(pr) });
    await assert.rejects(resolve(), /not on the linked PR/);
    assert.deepEqual(states, []);

    parent.id = pr.id;
    const refreshing = desk.refresh(spec);
    await reading.promise;
    try {
        assert.deepEqual(await resolve(), { resolved: true, canResolve: false, canUnresolve: true });
    } finally { release.resolve(); }
    await refreshing;
    assert.equal(desk.snapshot(spec).threads[0].resolved, true);
    assert.deepEqual(states, [true]);
});

test("batch edits reject overlaps and defer replies claiming a fix until the linked PR contains it", async t => {
    const { desk, pr, make, file, content, workspace } = await reviewFixture(t);
    await desk.saveDraft(await make("requirement"));
    await desk.saveDraft(await make("requirement", { body: "Conflicting suggestion" }));
    await desk.link("Demo");
    await assert.rejects(desk.startBatch({ spec: "Demo", all: true }, "panel"), /linked PR changed/);
    const { id } = await desk.startBatch({ spec: "Demo", all: true, revision: revision(pr) }, "panel");
    const job = await desk.readBatch(id);
    for (const [index, item] of job.items.entries()) await desk.reportBatch({ batchId: id, attempt: job.attempt, itemId: item.itemId,
        outcome: "edit", body: "Changed wording", replacement: `change ${index}` });
    await assert.rejects(desk.applyBatch({ id, items: job.items.map(item => item.itemId), confirm: true }), /Overlapping/);
    assert.equal(await workspace.source(file), content);
    const baseHead = pr.baseHead;
    pr.baseHead = "moved-base";
    await assert.rejects(desk.applyBatch({ id, items: [job.items[0].itemId], confirm: true }), /PR head or base changed/);
    assert.equal(await workspace.source(file), content);
    pr.baseHead = baseHead;
    await desk.applyBatch({ id, items: [job.items[0].itemId], confirm: true });
    assert.match(await workspace.source(file), /change 0/);
    assert.match((await desk.readyReplies(id)).entries[0].reason, /not verified/);
    await workspace.undo();
    assert.equal(await workspace.source(file), content);
});

test("linked comments keep GitHub coordinates while local anchors and verified replies follow independent edits", async t => {
    const { desk, pr, file, content, workspace, threads, refreshPreview } = await reviewFixture(t);
    const spec = "Demo";
    const setMap = (first, next) => {
        workspace.previews.get(spec).map = { sec_1: { file, line: first }, sec_2: { file, line: next } };
    };
    setMap(3, 4);
    threads.push(...[3, 4].map(line => ({ id: `T${line}`, rootId: 30 + line, path: file, line, side: "RIGHT",
        body: `Change line ${line}`, resolved: false, replies: [] })));
    await desk.link(spec); await desk.refresh(spec);
    const { id } = await desk.startBatch({ spec, all: true, revision: revision(pr) }, "panel");
    const batch = await desk.readBatch(id);
    const [a, b] = batch.items;
    for (const [item, replacement] of [[a, `New intro.\n${a.source.original}`], [b, "Next line.\n"]]) {
        await desk.reportBatch({ batchId: id, attempt: batch.attempt, itemId: item.itemId, outcome: "edit", body: "Updated.", replacement });
    }
    await desk.applyBatch({ id, items: [a.itemId], confirm: true });
    await refreshPreview(); setMap(4, 5);
    const [, moved] = (await desk.refresh(spec)).threads;
    assert.deepEqual([moved.line, moved.placement.line], [4, 5]);
    await desk.applyBatch({ id, items: [b.itemId], confirm: true });
    assert.equal(await workspace.source(file), content.replace("A **bold**", "New intro.\r\nA **bold**").replace("Another line.", "Next line."));
    assert.equal((await desk.readyReplies(id)).entries.every(entry => entry.reason?.includes("not verified")), true);
    const command = workspace.command;
    pr.head = "published-edits";
    workspace.command = async (program, args) => args[0] === "show" && args[1] === `${pr.head}:${file}` ? workspace.source(file) : command(program, args);
    assert.deepEqual((await desk.readyReplies(id)).entries.map(entry => [entry.thread, entry.reason]), [["T3", undefined], ["T4", undefined]]);
});

const sampleRule = {
    group: "Terminology", title: "Use a specific term", issue: "A vague term hides which obligation applies.",
    change: "Name the type of obligation explicitly.", before: "It follows the requirement.", after: "It follows the safety requirement.",
};

for (const replacement of ["safety requirement", "obligation"]) test(`remaining rules reuse an identical shared edit: ${replacement}`, async t => {
    const { workspace, make, file, content, refreshPreview, root } = await fixture(t);
    const desk = workspace.review, spec = "Demo";
    const drafts = [];
    for (const quote of ["Scope", "bold", "line."]) {
        const draft = await desk.saveDraft(await make(quote));
        await desk.markRule({ spec, key: `local:${draft.id}`, marked: true });
        drafts.push(draft);
    }
    await desk.saveDraft(await make("Another"));
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const job = await desk.readBatch(id);
    const report = (itemId, outcome, fields) => desk.reportBatch({ batchId: id, attempt: job.attempt, itemId, outcome, body: "Reviewed.", ...fields });
    const shared = { file, before: "requirement", after: replacement };
    const distinct = [{ file, before: "Scope", after: "Applicability" }, { file, before: "bold", after: "important" },
        { file, before: "line.", after: "sentence." }];
    const items = drafts.map(draft => job.items.find(item => item.key === `local:${draft.id}`).itemId);
    for (const [i, itemId] of items.entries()) await report(itemId, "rule", { rule: { ...sampleRule, title: `Rule ${i + 1}` }, edits: [shared, distinct[i]] });
    const ordinary = job.items.find(item => item.quote === "Another").itemId;
    await report(ordinary, "edit", { replacement: "A second" });
    await desk.applyBatch({ id, items: [ordinary], confirm: true });
    const applyRule = itemId => desk.applyBatch({ id, items: [itemId], confirm: true, confirmExpanded: itemId });
    await applyRule(items[0]);
    await refreshPreview();
    assert.deepEqual(desk.snapshot(spec).batches[0].items.slice(1, 3).map(item => item.stale), [false, false]);
    await applyRule(items[1]);
    await applyRule(items[2]);
    assert.equal(await workspace.source(file), content.replace("Another", "A second").replace("Scope", "Applicability")
        .replace("bold", "important").replace("requirement", replacement).replace("line.", "sentence."));
    assert.deepEqual([...(await readRules(root)).rules.keys()], ["RULE-001", "RULE-002", "RULE-003"]);
});

for (const [accepted, conflicting] of [["obligation", "condition"], ["safety requirement", "security requirement"]])
test(`a conflicting rule edit still becomes stale after a partial apply: ${accepted}`, async t => {
    const { workspace, make, file, content, refreshPreview, root } = await fixture(t);
    const desk = workspace.review, spec = "Demo";
    for (const quote of ["Scope", "bold"]) {
        const draft = await desk.saveDraft(await make(quote));
        await desk.markRule({ spec, key: `local:${draft.id}`, marked: true });
    }
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const job = await desk.readBatch(id);
    for (const [i, item] of job.items.entries()) await desk.reportBatch({ batchId: id, attempt: job.attempt, itemId: item.itemId,
        outcome: "rule", body: "Reviewed.", rule: sampleRule, edits: [{ file, before: "requirement", after: i ? conflicting : accepted }] });
    const [first, second] = job.items;
    const apply = ({ itemId }) => desk.applyBatch({ id, items: [itemId], confirm: true, confirmExpanded: itemId });
    await apply(first);
    await refreshPreview();
    assert.equal(desk.snapshot(spec).batches[0].items[1].stale, true);
    await assert.rejects(apply(second), /overlaps an applied edit/);
    assert.equal(await workspace.source(file), content.replace("requirement", accepted));
    assert.deepEqual([...(await readRules(root)).rules.keys()], ["RULE-001"]);
});

test("an unlinked rule with out-of-context edits waits for ordinary edits without calling GitHub", async t => {
    const { workspace, root, make, file, content } = await fixture(t);
    workspace.api = async () => assert.fail("Unlinked batches must not call GitHub");
    const { review: desk } = workspace, spec = "Demo";
    const draft = await desk.saveDraft(await make("requirement"));
    await desk.saveDraft(await make("Another line"));
    await desk.markRule({ spec, key: `local:${draft.id}`, marked: true });
    const { id } = await desk.startBatch({ spec, all: true }, "panel");
    const job = await desk.readBatch(id);
    const [rule, ordinary] = job.items;
    await desk.reportBatch({ batchId: id, attempt: job.attempt, itemId: rule.itemId, outcome: "rule",
        body: "Reviewed the document.", rule: sampleRule, edits: [
            { file, before: "requirement", after: "safety requirement" },
            { file, before: "**bold**", after: "**important**" },
        ] });
    await desk.reportBatch({ batchId: id, attempt: job.attempt, itemId: ordinary.itemId, outcome: "edit",
        body: "Changed the next line.", replacement: "Next line" });
    await assert.rejects(desk.applyBatch({ id, items: [rule.itemId], confirm: true, confirmExpanded: rule.itemId }), /ordinary proposals/);
    await desk.applyBatch({ id, items: [ordinary.itemId], confirm: true });
    const ordinaryText = content.replace("Another line", "Next line");
    assert.equal(await workspace.source(file), ordinaryText);
    assert.equal((await readRules(root)).text, null);
    await desk.applyBatch({ id, items: [rule.itemId], confirm: true, confirmExpanded: rule.itemId });
    assert.equal(await workspace.source(file), ordinaryText.replace("requirement", "safety requirement").replace("**bold**", "**important**"));
    assert.equal((await readRules(root)).rules.get("RULE-001").title, sampleRule.title);
    await assert.rejects(desk.readyReplies(id), /not GitHub replies/);
    assert.equal(desk.snapshot(spec).pr, null);
});

test("rule directives recognize explicit keywords but ignore quoted, inline, and fenced examples", () => {
    const thread = { id: "T1", body: "Please mention `!rule`.\n> !rule\n```\n!rule\n```", replies: [] };
    assert.equal(latestDirective(thread), null);
    thread.replies.push({ id: "r1", body: "This should become guidance.\n!rule" }, { id: "r2", body: "!rule RULE-021: cover exceptions" });
    assert.deepEqual([latestDirective(thread).id, latestDirective(thread).note], ["RULE-021", "cover exceptions"]);
});

test("the rule checkbox batches whole-document edits, preserves other rules, and informs future rewrites", async t => {
    const { desk, make, pr, workspace, file, content, root, sends } = await reviewFixture(t);
    const shared = "source/Demo/appendix.md";
    await writeFile(path.join(root, shared), "Another requirement in the appendix.\n");
    const preview = workspace.previews.get("Demo");
    preview.map.appendix = { file: shared, line: 1, endLine: 1 };
    preview.files[shared] = digest(await workspace.source(shared));
    preview.fingerprint = await workspace.fingerprint("Demo");
    const existing = "# Local guidance\n\n## Terminology\n\nExisting editorial notes.\n\n### RULE-005: Unrelated rule\n\nPreserve this note.\n";
    await writeFile(path.join(root, "rules.md"), existing);
    const draft = await desk.saveDraft(await make("requirement"));
    await desk.markRule({ spec: "Demo", key: `local:${draft.id}`, marked: true });
    assert.equal((await desk.ruleSnapshot("Demo")).drafts[0].ruleStatus.pending, true);
    assert.equal(sends.length, 0);
    await desk.link("Demo");
    const { id } = await desk.startBatch({ spec: "Demo", all: true, revision: revision(pr) }, "panel");
    const batch = await desk.readBatch(id);
    assert.equal(batch.rules, existing);
    assert.deepEqual(Object.keys(batch.document.files), [shared, file]);
    assert.equal(batch.items[0].rule.id, "RULE-006");
    const report = { batchId: id, attempt: batch.attempt, itemId: batch.items[0].itemId, outcome: "rule", rule: sampleRule, body: "Reviewed both document files." };
    await assert.rejects(desk.reportBatch({ ...report, edits: [{ file: "source/Other/spec.md", before: "foo", after: "bar", relatedReason: "Not allowed for rules." }] }), /must be in authored Markdown/);
    await desk.reportBatch({ ...report, edits: [
        { file, before: "A **bold** requirement.", after: "A **bold** safety requirement." },
        { file: shared, before: "Another requirement", after: "Another safety requirement" },
    ] });
    assert.equal(await workspace.source(file), content);
    assert.equal(await readFile(path.join(root, "rules.md"), "utf8"), existing);
    assert.equal((await desk.readyReplies(id)).entries.length, 0, "A proposed rule is not ready to reply with");
    const external = `${existing}\nUnrelated concurrent edit.\n`;
    await writeFile(path.join(root, "rules.md"), external);
    await assert.rejects(desk.applyBatch({ id, items: [report.itemId], confirm: true }), /rules\.md changed/);
    assert.equal(await workspace.source(file), content);
    assert.equal(await readFile(path.join(root, "rules.md"), "utf8"), external);
    await writeFile(path.join(root, "rules.md"), existing);
    await desk.applyBatch({ id, items: [report.itemId], confirm: true, confirmExpanded: report.itemId });
    const registry = await readRules(root);
    assert.equal(registry.rules.get("RULE-006").group, "Terminology");
    assert.match(registry.text, /Preserve this note/);
    assert.match(await workspace.source(file), /bold\*\* safety requirement/);
    assert.equal(await workspace.source(shared), "Another safety requirement in the appendix.\n");
    assert.equal((await desk.ruleSnapshot("Demo")).drafts[0].ruleStatus.pending, false);
    const ready = await desk.readyReplies(id);
    assert.match(ready.entries[0].body, /\*\*Before:\*\* It follows the requirement\./);
    const params = { id, revision: revision(pr), viewer: ready.viewer, confirm: true };
    await assert.rejects(desk.sendReplies({ ...params, entries: [{ id: report.itemId, body: "Omitted the rule" }] }), /included exactly/);
    assert.deepEqual(await desk.sendReplies({ ...params, entries: ready.entries }), [{ id: report.itemId, state: "local" }]);
    await workspace.undo();
    assert.equal(await readFile(path.join(root, "rules.md"), "utf8"), existing);
    assert.equal((await desk.readyReplies(id)).entries.length, 0);
    await workspace.undo();
    await workspace.undo();
    await reviewFixtureRulesRewrite(workspace, existing, sends);
});

async function reviewFixtureRulesRewrite(workspace, guide, sends) {
    const file = "source/Demo/spec.md", source = await workspace.source(file);
    workspace.previews.set("Demo", { map: { clause: { file, line: 3 } }, files: { [file]: digest(source) }, fingerprint: await workspace.fingerprint("Demo") });
    const request = await workspace.createEdit({ spec: "Demo", anchor: "clause", quote: "requirement", sourceHash: digest(source), instruction: "Clarify this" }, "panel");
    assert.equal((await workspace.readRequestWithRules(request.id)).rules, guide);
    assert.match(sends.at(-1).prompt, /Apply the repository's rules.md guidance/);
}

test("a PR directive creates a rule and a later reply revises the same number without reposting an old request", async t => {
    const { desk, pr, threads, calls, file, root } = await reviewFixture(t);
    const thread = { id: "T-rule", rootId: 31, path: file, line: 3, side: "RIGHT", body: "Standardize this.\n!rule", replies: [], resolved: false };
    threads.push(thread);
    await desk.link("Demo");
    const run = async expected => {
        const { id } = await desk.startBatch({ spec: "Demo", all: true, revision: revision(pr) }, "panel");
        const batch = await desk.readBatch(id);
        const [item] = batch.items;
        assert.equal(item.rule.id, "RULE-001");
        assert.equal(Boolean(item.rule.previous), expected);
        await desk.reportBatch({ batchId: id, attempt: batch.attempt, itemId: item.itemId, outcome: "rule",
            body: "Reviewed the document. No additional matches.", rule: { ...sampleRule, ...(expected ? { change: "Name the obligation in prose." } : {}) }, edits: [] });
        await desk.applyBatch({ id, items: [item.itemId], confirm: true });
        const ready = await desk.readyReplies(id);
        assert.deepEqual(await desk.sendReplies({ id, entries: ready.entries, revision: revision(pr), viewer: ready.viewer, confirm: true }), [{ id: item.itemId, state: "posted" }]);
    };
    await run(false);
    const source = await desk.ws.source(file);
    desk.ws.previews.set("Demo", { map: { clause: { file, line: 3 } }, files: { [file]: digest(source) }, fingerprint: await desk.ws.fingerprint("Demo") });
    thread.replies.push({ id: "request-revision", body: "!rule: include exceptions", author: "reviewer" });
    await run(true);
    const registry = await readRules(root);
    assert.equal(registry.rules.size, 1);
    assert.match(registry.rules.get("RULE-001").text, /Name the obligation in prose/);
    assert.match(calls.at(-1).endpoint, /comments\/31\/replies$/);
    assert.match(calls.at(-1).body.body, /Revised \*\*RULE-001\*\*/);
    await desk.refresh("Demo");
    assert.deepEqual((await desk.ruleSnapshot("Demo")).threads[0].ruleStatus, {
        id: "RULE-001", pending: false, directive: false, error: null,
    });
    await desk.ws.undo();
    assert.match((await readRules(root)).rules.get("RULE-001").text, /Name the type of obligation explicitly/);
    await desk.ws.undo();
    assert.equal((await readRules(root)).text, null, "Undo removes rules.md when the first batch created it");
});
test("the preview serves same-part JSON and sibling JSON-LD examples, not other JSON files", async t => {
    const { workspace, root } = await fixture(t);
    workspace.specs.push({ name: "WoT-Binding", main: "source/WoT-Binding/spec.md" });
    const published = path.join(root, "_work", "docs");
    const local = "examples/pump-operating-descriptor.json";
    const sibling = "../WoT-Binding/examples/40-pubsub-actions.jsonld";
    await mkdir(path.join(published, "Demo", "examples"));
    await mkdir(path.join(published, "WoT-Binding", "examples"), { recursive: true });
    await mkdir(path.join(published, "Unknown", "examples"), { recursive: true });
    await writeFile(path.join(published, "Demo", local), '{"pump":"demo"}');
    await writeFile(path.resolve(published, "Demo", sibling), '{"@id":"urn:demo"}');
    await writeFile(path.join(published, "Demo", "manifest.json"), "{}");
    await writeFile(path.join(published, "Demo", "examples", "notes.md"), "Not an example");
    await writeFile(path.join(published, "Unknown", "examples", "sample.json"), "{}");
    await symlink(path.join(published, "Demo"), path.join(published, "Demo", "examples", "alias"), "junction");

    const server = await startServer(workspace, "Demo", "panel");
    t.after(() => server.close());
    const preview = new URL("render/Demo/index.html", server.url);
    for (const [link, mime, body] of [[local, "application/json", { pump: "demo" }], [sibling, "application/ld+json", { "@id": "urn:demo" }]]) {
        const response = await fetch(new URL(link, preview));
        assert.equal(response.status, 200, await response.clone().text());
        assert.equal(response.headers.get("content-type"), `${mime}; charset=utf-8`);
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert.deepEqual(await response.json(), body);
    }
    for (const link of ["manifest.json", "examples/notes.md", "examples/alias/manifest.json",
        "examples/%2e%2e%2fmanifest.json", "examples/%2e%2e%5cmanifest.json", "../../../state.json", "../Unknown/examples/sample.json"]) {
        assert.equal((await fetch(new URL(link, preview))).status, 400, link);
    }
    const unauthenticated = new URL(`/render/Demo/${local}`, preview);
    assert.equal((await fetch(unauthenticated)).status, 400);
});

test("loopback HTTP requires origin/token, serves actual publication assets with script sandbox", async t => {
    const { workspace } = await fixture(t);
    const server = await startServer(workspace, "Demo", "panel");
    t.after(() => server.close());
    const url = new URL(server.url), token = url.pathname.split("/")[1];
    const app = await fetch(server.url);
    assert.equal(app.status, 200); assert.match(await app.text(), /Specification review/);
    const invalid = await fetch(new URL("api/status", server.url), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(invalid.status, 400);
    const status = await fetch(new URL("api/status", server.url), { method: "POST", headers: { "Content-Type": "application/json", "Origin": url.origin, "X-Review-Key": token }, body: "{}" });
    assert.equal(status.status, 200); assert.equal((await status.json()).branch, "feature");
    const html = await fetch(new URL("render/Demo/index.html", server.url));
    assert.equal(html.status, 200); assert.match(html.headers.get("content-security-policy"), /script-src 'none'/);
    assert.match(html.headers.get("content-security-policy"), /sandbox allow-same-origin/);
    assert.match(await html.text(), /id="review-preview-light"/);
    assert.doesNotMatch(await readFile(path.join(workspace.root, "_work", "docs", "Demo", "index.html"), "utf8"), /review-preview-light/, "Serving light mode must not modify generated HTML");
    assert.equal((await fetch(new URL("workspace.mjs", server.url))).status, 400);
    assert.equal((await fetch(new URL("render/Demo/spec.md", server.url))).status, 400);
});

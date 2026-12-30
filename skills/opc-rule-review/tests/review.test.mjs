import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const skill = fileURLToPath(new URL("../", import.meta.url));
const file = "source/A/spec.md";
const rules = "### RULE-001: Use the defined term\n**Forbidden:** old term\n";
const source = "# Scope\r\n\r\nUse the old term.\r\n";

async function fixture(t) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "opc-rule-cli-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const root = path.join(dir, "specs"), state = path.join(dir, "ledger.json"), report = path.join(dir, "report.json");
    const scripts = path.join(dir, "plugin", "scripts");
    await cp(path.join(skill, "scripts"), scripts, { recursive: true });
    for (const spec of ["A", "B", "C"]) {
        const folder = path.join(root, "source", spec);
        await mkdir(folder, { recursive: true });
        await writeFile(path.join(folder, "manifest.json"), JSON.stringify({ model: `${spec}.NodeSet2.xml` }));
        await writeFile(path.join(folder, "spec.md"), source);
    }
    await mkdir(path.join(root, "model"));
    for (const name of ["A", "B", "C"]) await writeFile(path.join(root, "model", `${name}.NodeSet2.xml`), "<UANodeSet/>");
    await writeFile(path.join(root, "rules.md"), rules);
    const run = async (command, ...args) => JSON.parse((await exec(process.execPath,
        [path.join(scripts, "review.mjs"), command, "--root", root, "--state", state, ...args], { cwd: dir })).stdout);
    const submit = async data => {
        await writeFile(report, JSON.stringify(data));
        return run("report", "--report", report);
    };
    return { root, dir, run, submit };
}

function response(request) {
    const { id, batch, checks, sections } = request;
    const findings = [], results = [];
    for (const check of checks) {
        const section = sections.find(entry => entry.id === check.section);
        if (!section || section.file === file && section.source.includes("old term")) {
            results.push({ ...check, outcome: "violation", evidence: "The defined term is missing." });
            findings.push({ rule: check.rule, file, first: 3, last: 3, original: "old term", impact: "Undefined name",
                replacement: "new term", verification: "Scope and exception both refer to the same definition." });
        } else results.push({ ...check, outcome: "compliant", evidence: "No obsolete term.", excerpt: section.source.trim() });
    }
    return { id, batch, results, findings };
}

test("standalone discovery honors all, subset and model scope without extending edit rights", async t => {
    const { run, root, dir, submit } = await fixture(t);
    const inventory = await run("discover");
    assert.deepEqual(inventory.specs.map(item => item.name).sort(), ["A", "B", "C"]);
    await assert.rejects(run("start", "--models", "skip"), /Choose --all/);
    await assert.rejects(run("start", "--spec", "Unknown", "--models", "skip"), /Unknown specification/);
    await assert.rejects(run("start", "--spec", "A", "--models", "skip", "--authored", "source/B/spec.md"), /Not an authored/);
    const subset = await run("start", "--spec", "A", "--spec", "C", "--models", "selected");
    assert.deepEqual(subset.specifications.map(item => item.spec), ["A", "C"]);
    assert.deepEqual(subset.modelCandidates, ["model/A.NodeSet2.xml", "model/C.NodeSet2.xml"]);
    for (const spec of ["A", "C"]) {
        for (const pass of ["rules", "sections", "cross", "verify"]) {
            const request = await run("next");
            assert.deepEqual(request.selectedSpecs, ["A", "C"]);
            assert.equal(request.spec, spec);
            assert.equal(request.pass, pass);
            const matches = request.checks.map(item => ({ ...item, outcome: "notApplicable", evidence: "Synthetic exception." }));
            await submit({ id: request.id, batch: request.batch, results: matches, findings: [],
                exceptions: request.candidates.map(match => ({ id: match.id, reason: "Quoted example." })) });
        }
    }
    assert.equal((await run("next")).totals.remaining, 0);
    await rm(path.join(dir, "ledger.json"));
    assert.deepEqual((await run("start", "--all", "--models", "all")).modelCandidates, inventory.models);
    assert.equal((await run("status")).specifications.length, 3);
    await writeFile(path.join(root, "source/B/spec.md"), "Changed outside the review.");
    await assert.rejects(run("status"), /B or rules changed/);
});

test("a read-only review uses the selected rules file and retries missing checks without permitting edits", async t => {
    const { run, root, submit, dir } = await fixture(t);
    await rm(path.join(root, "rules.md"));
    const args = ["--spec", "A", "--models", "skip", "--authored", file];
    await assert.rejects(run("start", ...args), /baseline incomplete/);
    const rubric = path.join(dir, "rubric.md");
    await writeFile(rubric, rules);
    const initial = await run("start", ...args, "--rules", rubric);
    assert.deepEqual(initial.modelCandidates, []);
    const first = await run("next");
    const report = response(first);
    report.results.shift();
    await submit(report);
    const retry = await run("next");
    assert.notEqual(retry.batch, first.batch);
    assert.deepEqual(retry.checks, [first.checks[0]]);
    await assert.rejects(submit(report), /no longer active/);
    await assert.rejects(run("apply", "--accept", "anything"), /--fix/);
    await writeFile(rubric, rules + "Additional condition.");
    await assert.rejects(run("next"), /Rules changed/);
    assert.equal(await readFile(path.join(root, file), "utf8"), source);
});

test("all four passes persist between processes, apply only verified findings, and require a fresh ledger", async t => {
    const { run, submit, root } = await fixture(t);
    const args = ["--spec", "A", "--models", "skip", "--fix", "--authored", file];
    await run("start", ...args);
    await assert.rejects(run("apply", "--accept", "anything"), /must be complete/);
    for (const pass of ["rules", "sections", "cross", "verify"]) {
        const request = await run("next");
        assert.equal(request.pass, pass);
        await submit(response(request));
    }
    const [{ findings }] = await run("findings");
    assert.equal(findings.length, 1);
    const coverage = await run("coverage", "--spec", "A", "--rule", "RULE-001");
    assert.equal(coverage.at(-1).verify.outcome, "violation");
    await assert.rejects(run("apply", "--accept", findings[0].id, "--accept", "not-a-finding"), /Unknown finding/);
    assert.equal(await readFile(path.join(root, file), "utf8"), source);
    await writeFile(path.join(root, file), source + "Concurrent change.");
    await assert.rejects(run("apply", "--accept", findings[0].id), /changed/);
    await writeFile(path.join(root, file), source);
    await run("apply", "--accept", findings[0].id);
    assert.equal(await readFile(path.join(root, file), "utf8"), source.replace("old term", "new term"));
    assert.equal(await readFile(path.join(root, "source/B/spec.md"), "utf8"), source);
    await assert.rejects(run("apply", "--accept", findings[0].id), /fresh review/);
});

test("the packaged engine matches the canvas distribution", async () => {
    await exec(process.execPath, [path.resolve(skill, "..", "..", "tools", "sync-rule-review.mjs"), "--check"]);
});

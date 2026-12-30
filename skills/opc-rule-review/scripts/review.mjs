import { randomUUID } from "node:crypto";
import { lstat, readFile, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { RuleEngine } from "./shared/rule-engine.mjs";
import { check, contained, digest, fingerprintInputs, hashInputs } from "./shared/rule-files.mjs";
import { readRules } from "./shared/rules.mjs";

const repeated = { type: "string", multiple: true };
const { values: options, positionals } = parseArgs({ allowPositionals: true, options: {
    root: { type: "string", default: "." }, state: { type: "string" }, rules: { type: "string" },
    all: { type: "boolean" }, spec: repeated, models: { type: "string" }, fix: { type: "boolean" },
    authored: repeated, accept: repeated, report: { type: "string" }, rule: { type: "string" },
} });
const [command] = positionals;
const root = await realpath(options.root);
const json = async file => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
const canonical = text => text.replace(/\r\n?/g, "\n");
const isModel = file => /nodeset2?\.xml$/i.test(file);
const inside = (dir, file) => {
    const rel = path.relative(dir, file);
    return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
};

async function discover() {
    const specs = [], models = [];
    const source = path.join(root, "source");
    check((await lstat(source)).isDirectory(), "Expected a source directory, not a link.");
    for (const entry of await readdir(source, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const manifest = `source/${entry.name}/manifest.json`;
        let metadata;
        try { metadata = await json(await contained(root, manifest)); }
        catch (error) { if (error.code === "ENOENT") continue; throw error; }
        specs.push({ name: entry.name, manifest, title: metadata.identity?.title, number: metadata.identity?.docNumber });
    }
    async function visit(relative) {
        for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
            if (entry.name.startsWith(".") || ["node_modules", "_work", "bin", "obj"].includes(entry.name)) continue;
            const file = relative ? `${relative}/${entry.name}` : entry.name;
            if (entry.isDirectory()) await visit(file);
            else if (entry.isFile() && isModel(file)) models.push(file);
        }
    }
    await visit("");
    return { specs, models: models.sort() };
}

async function save(file, contents, expected) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
        await writeFile(temp, contents, { flag: "wx", mode: (await lstat(file)).mode });
        check(digest(await readFile(file)) === expected, `Concurrent change to ${file}; nothing written to that file.`);
        await rename(temp, file);
    } finally { await unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; }); }
}

// The portable runner uses authored paths confirmed at intake, never a fabricated Publisher map.
async function workspace(spec, state) {
    const inputs = await fingerprintInputs(root, spec);
    const fingerprint = hashInputs(inputs);
    const authored = new Set(state.authored.filter(file => file.startsWith(`source/${spec}/`)));
    const preview = { fingerprint, files: {}, map: {}, authored };
    return {
        root, rulesPath: state.rules, previews: new Map([[spec, preview]]),
        exclusive: task => task(), preview: () => preview, fingerprintInputs: () => inputs,
        hashInputs, fingerprint: async () => hashInputs(await fingerprintInputs(root, spec)),
    };
}

function persist(run) {
    const { sources, prepared, results, exceptions, ...data } = run;
    return { ...data, results: [...results], exceptions: [...exceptions] };
}

async function restore(state, stored) {
    const ws = await workspace(stored.spec, state);
    check(ws.previews.get(stored.spec).fingerprint === stored.fingerprint, `${stored.spec} changed. Start a fresh review.`);
    const engine = new RuleEngine(ws);
    const run = await engine.start(stored.spec);
    check(run.rulesHash === stored.rulesHash, "Rules changed. Start a fresh review.");
    Object.assign(run, stored, { results: new Map(stored.results), exceptions: new Map(stored.exceptions) });
    return { engine, run };
}

async function start(stateFile) {
    const { specs, models } = await discover();
    check(!!options.all !== !!options.spec?.length, "Choose --all or repeat --spec NAME.");
    const names = options.all ? specs.map(spec => spec.name) : [...new Set(options.spec)];
    check(names.length, "No specification manifests found.");
    for (const name of names) check(specs.some(spec => spec.name === name), `Unknown specification: ${name}`);
    check(["skip", "selected", "all"].includes(options.models), "Choose --models skip, selected, or all.");
    const rules = path.resolve(root, options.rules ?? "rules.md");
    const registry = await readRules(root, rules);
    check(registry.rules.size, `No numbered rules in ${rules}. Ask for an authoritative file; baseline incomplete.`);
    const authored = [...new Set((options.authored ?? []).map(file => file.replaceAll("\\", "/")))];
    const state = { version: 1, root, rules, fix: !!options.fix, authored, models: options.models, targets: [], reviews: [] };
    const associated = new Set();
    for (const name of names) {
        const engine = new RuleEngine(await workspace(name, state));
        const run = await engine.start(name);
        check(run.rulesHash === registry.digest, "Rules changed during inventory.");
        for (const { file } of run.files) if (isModel(file)) associated.add(file);
        for (const file of models) {
            const basename = path.posix.basename(file).toLowerCase();
            if ([...run.sources.values()].some(source => source.value.toLowerCase().includes(basename))) associated.add(file);
        }
        state.reviews.push(persist(run));
    }
    for (const file of authored) check(state.reviews.some(review => review.files.some(item => item.file === file && item.editable)),
        `Not an authored Markdown file under a selected specification: ${file}`);
    state.targets = options.models === "all" ? models : options.models === "selected" ? [...associated].sort() : [];
    await writeFile(stateFile, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    return summary(state);
}

function summary(state) {
    const specifications = state.reviews.map(({ spec, state, total, results, gaps, findings, fingerprint }) =>
        ({ spec, state, fingerprint, checks: total, remaining: total - results.length, gaps: gaps.length, findings: findings.length }));
    const totals = { checks: 0, remaining: 0, gaps: 0, findings: 0 };
    for (const spec of specifications) for (const key of Object.keys(totals)) totals[key] += spec[key];
    return { models: state.models, modelCandidates: state.targets, applied: state.applied, totals, specifications };
}

async function apply(state) {
    check(state.fix && options.accept?.length, "Start in --fix mode and specify --accept FINDING_ID for each approved correction.");
    check(state.reviews.every(review => review.state === "complete"), "All selected rule checks must be complete.");
    const wanted = new Set(options.accept), writes = new Map();
    for (const review of state.reviews) {
        const { run } = await restore(state, review);
        for (const item of run.findings) {
            if (!wanted.delete(item.id)) continue;
            const { file, start, end, original, replacement } = item;
            check(!item.decision && !item.conflict && item.verification && typeof replacement === "string" &&
                state.authored.includes(file) && file.startsWith(`source/${run.spec}/`) && /\.md$/i.test(file),
                "Only verified editorial corrections to selected authored Markdown may be applied.");
            const target = await contained(root, file);
            check(target === path.resolve(root, file) && target !== state.rules && (await lstat(target)).isFile(),
                "The target is not a regular authored source.");
            if (!writes.has(file)) {
                const before = await readFile(target, "utf8");
                check(canonical(before) === run.sources.get(file)?.value, "Source changed during review.");
                check(!/<!--\s*(?:BEGIN GENERATED|AUTO-GENERATED)|^.*<auto-generated>/im.test(before),
                    `Protected generated content in ${file}. Review ownership manually.`);
                writes.set(file, { target, before, edits: new Map() });
            }
            const { edits } = writes.get(file);
            const prior = edits.get(start);
            check(!prior || prior.end === end && prior.replacement === replacement, "Conflicting corrections.");
            edits.set(start, { start, end, original, replacement });
        }
    }
    check(!wanted.size, "Unknown finding ID. No corrections applied.");
    for (const write of writes.values()) {
        const { before, edits } = write;
        const newline = before.includes("\r\n") ? "\r\n" : "\n";
        let value = canonical(before), limit = value.length;
        check(value.replaceAll("\n", newline) === before, "Mixed line endings require manual review.");
        for (const edit of [...edits.values()].sort((a, b) => b.start - a.start)) {
            check(edit.end <= limit && value.slice(edit.start, edit.end) === edit.original, "Stale or overlapping correction.");
            value = value.slice(0, edit.start) + edit.replacement + value.slice(edit.end);
            limit = edit.start;
        }
        write.after = value.replaceAll("\n", newline);
    }
    const applied = [];
    for (const [file, write] of writes) {
        try { await save(write.target, write.after, digest(write.before)); }
        catch (error) { throw new Error(`Already changed: ${applied.join(", ") || "none"}. ${error.message}`); }
        applied.push(file);
    }
    state.applied = applied;
    return { applied, next: "Start a new review against the updated source. Keep this ledger as prior evidence." };
}

async function main() {
    check(positionals.length === 1 && ["discover", "start", "next", "report", "status", "findings", "coverage", "apply"].includes(command),
        "Use discover, start, next, report, status, findings, coverage, or apply. See the packaged README.");
    if (command === "discover") return discover();
    check(options.state, "Supply --state PATH outside the target checkout.");
    const file = path.join(await realpath(path.dirname(path.resolve(options.state))), path.basename(options.state));
    check(!inside(root, file), "Keep the review ledger outside the checkout.");
    if (command === "start") return start(file);
    check((await lstat(file)).isFile(), "Use a regular review ledger file.");
    const raw = await readFile(file, "utf8"), state = JSON.parse(raw);
    check(state.version === 1 && state.root === root, "This ledger belongs to another workspace or version.");
    if (state.applied && command === "status") return summary(state);
    check(!state.applied, "Corrections applied. Start a fresh review.");
    if (["status", "findings", "coverage"].includes(command) ||
        command === "next" && state.reviews.every(review => review.state !== "running")) {
        for (const stored of state.reviews) {
            check(hashInputs(await fingerprintInputs(root, stored.spec)) === stored.fingerprint &&
                (await readRules(root, state.rules)).digest === stored.rulesHash, `${stored.spec} or rules changed. Start a fresh review.`);
        }
        if (command === "coverage") {
            const stored = state.reviews.find(review => review.spec === options.spec?.[0]);
            check(stored && options.spec.length === 1 && options.rule, "Choose one selected --spec NAME and --rule RULE-ID.");
            const { engine, run } = await restore(state, stored);
            return engine.coverage(run.spec, run.id, options.rule);
        }
        if (command === "findings") return state.reviews.map(({ spec, findings, gaps, notes }) => ({ spec, findings, gaps, notes }));
        return summary(state);
    }
    let result;
    if (command === "apply") result = await apply(state);
    else {
        const stored = state.reviews.find(review => review.state === "running");
        check(stored, "No active batch.");
        const { engine, run } = await restore(state, stored);
        if (command === "next") return { guidance: engine.guidance(run, "JSON report for the local helper"),
            selectedSpecs: state.reviews.map(item => item.spec), ...engine.read(run.id, run.batch) };
        check(options.report, "Supply --report with the current batch report JSON path.");
        await engine.report(await json(options.report));
        state.reviews[state.reviews.indexOf(stored)] = persist(run);
        result = summary(state);
    }
    await save(file, JSON.stringify(state), digest(raw));
    return result;
}

try { process.stdout.write(JSON.stringify(await main(), null, 2) + "\n"); }
catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }

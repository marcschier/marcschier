import { readFile } from "node:fs/promises";
import { check, contained, digest } from "./rule-files.mjs";
import { lines } from "./rules.mjs";

// Split at Markdown headings, not headings inside examples. Bound long clauses and data files
// without losing line numbers or splitting a single source line between review units.
function sectionsFor(file, source) {
    const markdown = /\.(?:md|markdown)$/i.test(file);
    const rows = markdown ? lines(source) : source.split(/\r?\n/).map(line => ({ line }));
    if (!rows.at(-1).line) rows.pop();
    const sections = [];
    let first = 1, title = file, size = 0;
    for (let i = 0; i < rows.length; i++) {
        const { line, visible } = rows[i];
        const heading = visible && /^ {0,3}#{1,6}\s+(.+)/.exec(line);
        if (i >= first && (heading || i - first + 1 >= 160 || size + line.length > 12000)) {
            sections.push({ file, first, last: i, title, size });
            first = i + 1;
            size = 0;
        }
        if (heading) title = heading[1].slice(0, 200);
        size += line.length + 1;
    }
    if (rows.length) sections.push({ file, first, last: rows.length, title, size });
    return { sections, rows };
}

function patterns(rule) {
    const literals = [];
    for (const { visible, line } of lines(rule.text)) {
        const match = visible && /^\*\*(Before|Forbidden|Capitalization):\*\*\s+(.+?)\s*$/.exec(line);
        if (!match) continue;
        const [, kind, value] = match;
        const literal = value.replace(/^`([^`]+)`$/, "$1");
        // Only literal matches. Never execute an expression from the repository.
        const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        literals.push({ kind, literal, pattern: new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,
            kind === "Capitalization" ? "giu" : "gu") });
    }
    return literals;
}

export async function inventory(ws, spec, preview, registry) {
    const starts = new Set([...registry.rules.values()].map(rule => rule.start));
    const malformed = registry.source.find(({ line, visible }, index) => visible && /^ {0,3}#{1,6}\s+RULE-\d/i.test(line) &&
        !starts.has(index));
    check(!malformed, `Unrecognized rule heading: ${malformed?.line}. Use "### RULE-001: Title".`);
    const inputs = await ws.fingerprintInputs(spec);
    check(ws.hashInputs(inputs) === preview.fingerprint, "Publication inputs changed. Rebuild the preview.");
    const rules = [...registry.rules.values()].map(({ id, title, group, reviewText }) => ({ id, title, group, text: reviewText }));
    const mapped = new Set(Object.values(preview.map).map(location => location.file));
    const sources = new Map(), files = [], sections = [], candidates = [];
    const add = async file => {
        const source = await readFile(await contained(ws.root, file), "utf8");
        check(inputs.get(file) === digest(source), `${file} changed. Rebuild the preview.`);
        sources.set(file, source);
    };
    for (const file of [...inputs.keys()].sort()) {
        if ((file.startsWith(`source/${spec}/`) || mapped.has(file) || Object.hasOwn(preview.files, file)) &&
            /\.(?:md|markdown|json|jsonld|xml|xsd|ya?ml|csv)$/i.test(file)) await add(file);
    }
    const references = [...sources.values()].join("\n").toLowerCase();
    for (const file of inputs.keys()) {
        if (!sources.has(file) && /^model\/.*\.(?:xml|xsd|json|jsonld|ya?ml)$/i.test(file) &&
            references.includes(file.split("/").at(-1).toLowerCase())) await add(file);
    }
    const detectors = rules.flatMap(rule => patterns(rule).map(pattern => ({ ...pattern, rule: rule.id })));
    for (const [file, source] of sources) {
        const { sections: parts, rows } = sectionsFor(file, source);
        files.push({ file, lines: rows.length, editable: /\.md$/i.test(file) && file !== "source/agreement-of-use.md" &&
            (preview.authored?.has(file) ?? (Object.hasOwn(preview.files, file) &&
                Object.values(preview.map).some(location => !location.generated && location.file === file))) });
        for (const part of parts) {
            part.id = `s${sections.length + 1}`;
            sections.push(part);
            for (const { rule, kind, pattern, literal } of detectors) {
                for (let i = part.first; i <= part.last; i++) {
                    for (const match of rows[i - 1].line.matchAll(pattern)) {
                        if (kind === "Capitalization" && match[0] === literal) continue;
                        candidates.push({ id: `m${candidates.length + 1}`, rule, section: part.id, file, kind,
                            line: i, column: match.index + 1, original: match[0] });
                    }
                }
            }
        }
    }
    check(sections.length, "No nonempty specification sources are available to review.");
    return { files, sections, rules, sources, candidates };
}

// A model can notice the first bad phrase and miss the same wording in a later clause.
// Make those locations explicit verification work without treating similarity as proof.
export function repetitions(run, ruleIds) {
    const seen = new Set(), matches = [];
    for (const { rule, original } of run.findings) {
        const key = `${rule}:${original}`;
        if (!ruleIds.has(rule) || seen.has(key) || original.trim().length < 4) continue;
        seen.add(key);
        for (const [file, { value, offsets }] of run.sources) {
            const known = run.findings.filter(item => item.rule === rule && item.file === file);
            let line = 1;
            for (let start = value.indexOf(original); start !== -1; start = value.indexOf(original, start + original.length)) {
                if (known.some(item => item.start <= start && item.end >= start + original.length)) continue;
                while (offsets[line] <= start) line++;
                matches.push({ id: `v${rule}-${matches.length + 1}`, kind: "Repeated excerpt", section: "all",
                    file, rule, original, line, column: start - offsets[line - 1] + 1 });
            }
        }
    }
    return matches;
}

export const instructions = {
    recheck: "Verify the actual corrections in each assigned section against all rules, including newly introduced issues. Trace the affected references and dependencies, and cite the counterpart checks. Report unresolved issues or decisions. Do not propose another automatic editing cycle.",
    rules: "Review by rule. For each assigned rule search every assigned range, including unchanged content, for ALL occurrences. Check each literal candidate in context; report a finding or explain its exception by candidate ID.",
    sections: "Review independently by section. Read each paragraph, heading, list, table, example and data record in order. Apply every assigned rule, including implicit references, omissions and boundary cases. Do not rely on an earlier pass.",
    cross: "Cross-check each assigned rule across files. Trace governing clauses and editions, definitions, producers, consumers, validation order, distinct error outcomes, inherited requirements, mappings, tables, profiles, schemas, NodeSets and examples. Cite the counterparts checked.",
    verify: "Independently challenge clean results and earlier findings. Search all files for repetitions and variants of each issue. Recheck exceptions, counterexamples and proposed wording against the governing requirements. Report missed occurrences, corrections or unresolved choices. Do not assume silence means compliance.",
};

export function sectionBatches(sections, pass = "sections") {
    const batches = [];
    let size = 0;
    for (const section of sections) {
        if (!batches.length || batches.at(-1).checks.length >= 16 || size + section.size > 24000) {
            batches.push({ pass, checks: [] });
            size = 0;
        }
        batches.at(-1).checks.push({ rule: "applicable", section: section.id });
        size += section.size;
    }
    return batches;
}

// Small reviews fit in a single result payload per pass. For larger reviews,
// collect one scoped verdict per rule and one independent verdict per section.
export function reviewBatches(rules, sections) {
    const batches = [];
    const add = (pass, group, parts) => {
        const checks = group.flatMap(rule => parts.map(section => ({ rule: rule.id, section: section.id })));
        batches.push({ pass, checks });
    };
    const groups = (items, max, size, weight) => {
        const result = [];
        let group = [], used = 0;
        for (const item of items) {
            if (group.length && (group.length >= max || used + weight(item) > size)) {
                result.push(group);
                group = [];
                used = 0;
            }
            group.push(item);
            used += weight(item);
        }
        if (group.length) result.push(group);
        return result;
    };
    const ordered = rules.toSorted((a, b) => (a.group ?? "").localeCompare(b.group ?? ""));
    const ruleGroups = count => groups(ordered, count, 16000, rule => rule.text.length);
    const parts = count => groups(sections, count, 24000, section => section.size);
    const compact = rules.length * sections.length > 64;
    const families = ruleGroups(12);
    const whole = [{ id: "all" }];
    if (compact) {
        for (const group of families) add("rules", group, whole);
        batches.push(...sectionBatches(sections));
    } else {
        const spans = parts(16);
        for (const group of ruleGroups(4)) for (const span of spans) add("rules", group, span);
        for (const span of parts(5)) for (const group of families) add("sections", group, span);
    }
    for (const pass of ["cross", "verify"]) for (const group of families) add(pass, group, whole);
    return batches;
}

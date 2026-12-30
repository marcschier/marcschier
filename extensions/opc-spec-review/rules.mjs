import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";

export const rulesFile = "rules.md";
const hash = value => createHash("sha256").update(value).digest("hex");
const idPattern = /^RULE-\d{3,}$/;
const heading = /^### (RULE-\d{3,})[ \t]*[:–—-][ \t]+(.+)$/;
const groupHeading = /^## ([^#].*)$/;
const link = /^<!-- opc-review-rule:([a-f0-9]{64}):([a-f0-9]{64}) -->$/;
const fields = ["group", "title", "issue", "change", "before", "after"];

function requireRule(value, message) {
    if (!value) throw new Error(message);
}

export function lines(text) {
    let fence;
    return text.split(/\r?\n/).map(line => {
        const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        const visible = !fence && !delimiter;
        if (delimiter && !fence) fence = delimiter[1];
        else if (delimiter && delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = null;
        return { line, visible };
    });
}

export function parseRules(text) {
    const source = lines(text ?? "");
    const groups = [], rules = new Map(), links = new Map();
    let group, current;
    for (const [i, { line, visible }] of source.entries()) {
        if (!visible) continue;
        const section = groupHeading.exec(line);
        const entry = heading.exec(line);
        if (/^#{1,3} /.test(line)) {
            if (current) { current.end = i; current = null; }
            if (group && /^#{1,2} /.test(line)) { group.end = i; group = null; }
        }
        if (section) {
            group = { name: section[1].trim(), end: source.length };
            groups.push(group);
        }
        if (entry) {
            requireRule(!rules.has(entry[1]), `Duplicate ${entry[1]} in ${rulesFile}. Resolve it before editing rules.`);
            current = { id: entry[1], group: group?.name ?? null, title: entry[2], start: i, end: source.length, links: [] };
            rules.set(current.id, current);
        }
        const marker = link.exec(line);
        if (marker && current) {
            current.links.push({ thread: marker[1], request: marker[2] });
            const prior = links.get(marker[1]);
            requireRule(!prior || prior.id === current.id, `A review thread is linked to more than one rule in ${rulesFile}.`);
            if (!prior) links.set(marker[1], { id: current.id, requests: new Set() });
            links.get(marker[1]).requests.add(marker[2]);
        }
    }
    for (const rule of rules.values()) {
        // The generated fields are the editable portion. Validation also needs any handwritten
        // exceptions and supplementary examples following the After field.
        rule.reviewText = source.slice(rule.start, rule.end).filter(({ visible, line }) => !visible || !link.test(line))
            .map(({ line }) => line).join("\n").trimEnd();
        const block = source.slice(rule.start + 1, rule.end);
        const labels = block.findIndex(({ line }) => /^\*\*After:\*\* /.test(line));
        if (labels >= 0 && ["Issue", "Change", "Before"].every(label => block.slice(0, labels).some(({ line }) => line.startsWith(`**${label}:** `)))) {
            let end = rule.start + labels + 2;
            while (end < rule.end && (!source[end].line.trim() || link.test(source[end].line))) end++;
            rule.end = end;
        }
        rule.text = source.slice(rule.start, rule.end).map(({ line }) => line).filter(line => !link.test(line)).join("\n").trimEnd();
    }
    return { source, groups, rules, links };
}

export async function readRules(root) {
    const target = path.join(root, rulesFile);
    let stat;
    try { stat = await lstat(target); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    requireRule(!stat || stat.isFile(), `${rulesFile} must be a regular file in the repository root.`);
    requireRule(!stat || stat.size <= 2_000_000, `${rulesFile} exceeds the canvas's 2 MB review limit.`);
    const text = stat ? await readFile(target, "utf8") : null;
    return { target, text, digest: text === null ? null : hash(text), ...parseRules(text) };
}

export function latestDirective(thread) {
    for (const message of [thread, ...thread.replies].reverse()) {
        const commands = lines(message.body ?? "").flatMap(({ line, visible }) => {
            if (!visible) return [];
            const match = /^ {0,3}!rule(?:[ \t]+(RULE-\d{3,}))?(?:[ \t]*:[ \t]*(.+))?[ \t]*$/i.exec(line);
            return match ? [{ id: match[1]?.toUpperCase(), note: match[2]?.trim() }] : [];
        });
        if (!commands.length) continue;
        const ids = [...new Set(commands.flatMap(command => command.id ?? []))];
        return { id: ids[0], note: commands.at(-1).note, digest: hash(JSON.stringify([message.id, message.body, commands])),
            error: ids.length > 1 ? "A comment refers to more than one rule. Specify one rule per thread." : null };
    }
    return null;
}

export function nextRuleNumber(registry) {
    return [...registry.rules.keys()].reduce((highest, id) => {
        const number = BigInt(id.slice(5));
        return number > highest ? number : highest;
    }, 0n) + 1n;
}

export function validateRule(value) {
    requireRule(value && typeof value === "object", "Provide a rule with a group, title, issue, change, and before/after examples.");
    const rule = {};
    for (const key of fields) {
        const part = value[key];
        requireRule(typeof part === "string" && part.trim() && part.length <= (key === "title" || key === "group" ? 100 : 1500) &&
            !/[\r\n]|<!--|-->/.test(part), `Provide a nonempty, single-line rule ${key}.`);
        rule[key] = part.trim();
    }
    requireRule(!/^[#>`~]/.test(rule.group) && !/^[#>`~]/.test(rule.title), "Use plain headings for the rule group and title.");
    requireRule(rule.before !== rule.after, "The before and after rule examples must differ.");
    return rule;
}

export function ruleText(id, rule) {
    requireRule(idPattern.test(id), "Invalid rule number.");
    return [`### ${id}: ${rule.title}`, "", `**Issue:** ${rule.issue}`, "", `**Change:** ${rule.change}`,
        "", `**Before:** ${rule.before}`, "", `**After:** ${rule.after}`].join("\n");
}

export function writeRule(text, id, proposal, thread, request) {
    const registry = parseRules(text);
    const previous = registry.rules.get(id);
    const markers = new Set([...(previous?.links ?? []), { thread, request }].map(item => `<!-- opc-review-rule:${item.thread}:${item.request} -->`));
    const block = [...ruleText(id, proposal).split("\n"), "", ...markers, ""];
    const result = registry.source.map(({ line }) => line);
    const newline = text?.includes("\r\n") ? "\r\n" : "\n";
    if (previous && previous.group?.toLowerCase() === proposal.group.toLowerCase()) {
        result.splice(previous.start, previous.end - previous.start, ...block, "");
        return `${result.join(newline).trimEnd()}${newline}`;
    }
    if (previous) result.splice(previous.start, previous.end - previous.start);
    if (text === null) result.splice(0, result.length, "# Specification editorial rules", "",
        "Apply these rules when editing any specification in this repository.", "");
    const groups = parseRules(result.join("\n")).groups.filter(item => item.name.toLowerCase() === proposal.group.toLowerCase());
    requireRule(groups.length < 2, `More than one "${proposal.group}" group exists in ${rulesFile}.`);
    const at = groups[0]?.end ?? result.length;
    result.splice(at, 0, "", ...(groups.length ? [] : [`## ${proposal.group}`, ""]), ...block);
    return `${result.join(newline).trimEnd()}${newline}`;
}

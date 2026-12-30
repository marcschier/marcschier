import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ReviewWorkspace } from "./workspace.mjs";
import { startServer } from "./server.mjs";
import { fixtureReport } from "./rule-check-fixture.mjs";

const root = await mkdtemp(path.join(os.tmpdir(), "opc-review-demo-"));
const spec = "Demo", file = "source/Demo/spec.md";
const showRuleCheck = process.argv.includes("--rule-check");
const output = path.join(root, "_work", "docs", spec);
const sections = [
    ["Scope", "This example defines how a controller reports the state of a device."],
    ["State reporting", "The controller shall report the current state when it receives a status request."],
    ["Unreachable devices", "If the device cannot be reached, the controller returns an unavailable result."],
    ["Examples", "An operator can request the state of a device before initiating maintenance."],
];
let server;
async function close() {
    await server?.close();
    await rm(root, { recursive: true, force: true });
}
try {
    await mkdir(path.join(root, "source", spec), { recursive: true });
    await mkdir(output, { recursive: true });
    await writeFile(path.join(root, "source", spec, "manifest.json"), "{}");
    const markdown = sections.map(([title, body]) => `## ${title}\n\n${body}\n\n`).join("");
    await writeFile(path.join(root, file), markdown);
    if (showRuleCheck) await writeFile(path.join(root, "rules.md"), [
        "## Terminology", "", "### RULE-001: Name the status request", "",
        "Use “status request” for the operation that retrieves the current device state.", "",
        "### RULE-002: Name the failure result", "",
        "State which result the controller reports and where it is defined. Do not assume that two failure outcomes are equivalent.", "",
    ].join("\n"));
    const map = Object.fromEntries(sections.map((_, i) => [`section-${i}`, { file, line: i * 4 + 1, endLine: i * 4 + 3 }]));
    const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const render = async () => {
        const source = (await workspace.source(file)).split("\n");
        const clauses = sections.map(([title], i) => `<section id="section-${i}"><h2>${i + 1} ${title} <a class="src" title="Edit source" href="#">✎</a></h2><p>${escape(source[i * 4 + 2])}</p></section>`).join("");
        await writeFile(path.join(output, "index.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><title>Device reporting — example</title><style>
            body{font:16px/1.65 Georgia,serif;margin:0}main{max-width:680px;margin:0 auto;padding:35px 40px 70px}
            header{border-bottom:1px solid #d5dce5;margin-bottom:28px;padding-block:0 12px;color:#465564}
            h1,h2{font-family:"Segoe UI",sans-serif}h1{font-size:30px;line-height:1.2;color:#182a42}h2{font-size:19px;margin-top:27px}
            a{color:#155a98}nav{font:14px/1.6 "Segoe UI",sans-serif}nav a{margin-right:14px}.src{font-size:12px}
            </style><main><header><small>SPECIFICATION REVIEW DEMO · SYNTHETIC DATA</small><h1>Device state reporting</h1>
            <p>This preview simulates the publisher, GitHub, and Copilot. No remote writes are possible.</p></header>
            <nav aria-label="Contents">${sections.map(([title], i) => `<a href="#section-${i}">${i + 1} ${title}</a>`).join("")}</nav>
            ${clauses}</main></html>`);
        await writeFile(path.join(output, "demo.stsmap.json"), JSON.stringify({ schema: 1, map }));
        return "Rendered synthetic demo.";
    };
    const workspace = new ReviewWorkspace(root, "demo", async ({ prompt }) => {
        const review = prompt.match(/Use read_rule_check with id ([\w-]+) and batch ([\w-]+)/);
        if (review && showRuleCheck) {
            const checks = workspace.review.ruleCheck;
            const request = checks.read(review[1], review[2]);
            const source = await workspace.source(file);
            const examples = [
                    { file, first: 15, last: 15, rule: "RULE-001", original: "request the state of a device", replacement: "send a status request",
                        impact: "The example uses a different phrase for the operation defined in State reporting.",
                        verification: "Checked State reporting: the request still returns the current state. Unavailable devices still report the separately defined failure result." },
                    { file, first: 11, last: 11, rule: "RULE-002", original: "an unavailable result", decision: true,
                        impact: "An implementer cannot tell which result to return. Confirm the result identifier before editing." },
            ].filter(item => source.includes(item.original));
            const report = fixtureReport(request, examples);
            if (request.pass === "verify") report.notes = "Synthetic results. No Copilot request or GitHub write was sent.";
            void checks.report(report).catch(error => process.stderr.write(`${error.message}\n`));
            return "demo-rule-check";
        }
        const batchId = prompt.match(/read_batch with batchId ([\w-]+)/)?.[1];
        if (!batchId) throw new Error("The demo only simulates the batch workflow.");
        void (async () => {
            const batch = await workspace.review.readBatch(batchId);
            for (const [index, item] of batch.items.entries()) {
                await new Promise(resolve => setTimeout(resolve, 600));
                const ids = { batchId, itemId: item.itemId, attempt: batch.attempt };
                if (item.rule) {
                    const source = await workspace.source(file);
                    await workspace.review.reportBatch({ ...ids, outcome: "rule", body: "Reviewed all four clauses for the synthetic example terminology.",
                        rule: { group: "Terminology", title: "Use status request consistently", issue: "Different terms can imply different operations.",
                            change: "Use status request when referring to the operation that retrieves a current device state.",
                            before: "The operator sends a state query.", after: "The operator sends a status request." },
                        edits: source.includes("An operator can request the state of a device before initiating maintenance.") ? [{
                            file, before: "An operator can request the state of a device before initiating maintenance.",
                            after: "An operator can send a status request before initiating maintenance.",
                        }] : [] });
                } else await workspace.review.reportBatch({ ...ids, outcome: "reply", body: `Demo outcome ${index + 1}: addressed in discussion. No source change proposed.` });
            }
        })().catch(error => process.stderr.write(`${error.message}\n`));
        return "demo-batch";
    }, [{ name: spec, number: "DEMO", main: file }], path.join(root, "state-v2.json"), { version: 1, requests: [], accepted: [] });
    workspace.command = async (command, args) => {
        if (command === "dotnet") return render();
        if (command === "git" && args[0] === "branch") return "demo\n";
        if (command === "git" && args[0] === "rev-parse") return "4ca31e2d38be-demo-head\n";
        if (command === "git" && args[0] === "show") return markdown;
        throw new Error("This operation is not simulated in the demo.");
    };
    await workspace.build(spec);
    const desk = workspace.review;
    await desk.saveDraft({ spec, element: "section-0", quote: "reports the state", fingerprint: workspace.previews.get(spec).fingerprint,
        body: "Could this say what counts as a device?" });
    const pr = { repo: "demo/device-reporting", number: 42, id: "demo-pr", title: "Clarify reporting behavior", state: "open",
        head: "4ca31e2d38be-demo-head", baseHead: "demo-base", base: "main" };
    const threads = [{
        id: "demo-thread", rootId: 1, author: "Reviewer", body: "Should the response also include when the state was observed?",
        path: file, line: 7, side: "RIGHT", resolved: false, canResolve: true, canUnresolve: true,
        replies: [{ id: "demo-reply", author: "Editor", body: "Good point. Let's check whether timestamps are covered elsewhere." }],
    }];
    desk.github.pull = async () => pr;
    desk.github.viewer = async () => "demo-editor";
    desk.github.threads = async () => structuredClone(threads);
    desk.github.discussion = async () => ({ pr, threads: await desk.github.threads(), conversation: [], reviews: [] });
    desk.github.resolutionTarget = async (_pr, id) => {
        const thread = threads.find(item => item.id === id);
        if (!thread) throw new Error("The thread is not on the linked PR.");
        return { ...thread };
    };
    desk.github.resolution = async (thread, resolved) => {
        threads.find(item => item.id === thread.id).resolved = resolved;
        return { resolved, canResolve: !resolved, canUnresolve: resolved };
    };
    desk.github.reply = async (_pr, thread, body) => {
        const reply = { id: Date.now(), author: "demo-editor", body };
        threads.find(item => item.id === thread.id).replies.push(reply);
        return reply;
    };
    await desk.link(spec);
    server = await startServer(workspace, spec, "demo", path.join(root, "theme.txt"));
    process.stdout.write(`${server.url}\n`);
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void close().catch(error => {
        process.exitCode = 1; process.stderr.write(`${error.message}\n`);
    }));
} catch (error) {
    await close();
    throw error;
}

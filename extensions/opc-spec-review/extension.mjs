import { joinSession, createCanvas, CanvasError } from "@github/copilot-sdk/extension";
import { ReviewWorkspace } from "./workspace.mjs";
import { startServer } from "./server.mjs";

const panels = new Map();
let workspace;
let session;
const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const string = { type: "string", minLength: 1 };
const documentEdit = object({ file: string, before: string, after: { type: "string" }, relatedReason: string }, ["file", "before", "after"]);
const evidence = object({ write: string, before: { type: "string" }, after: { type: "string" } }, ["write", "before", "after"]);
const lineRange = { file: string, first: { type: "integer", minimum: 1 }, last: { type: "integer", minimum: 1 } };
const actions = [
    ["status", "Read current specification, draft requests, preview and runtime status.", object({}), () => workspace.status()],
    ["rebuild", "Rebuild the actual publisher HTML and source maps from local files.", object({ spec: string }, ["spec"]), async input => {
        const result = await workspace.build(input.spec);
        return { spec: result.name, built: result.built, locations: Object.keys(result.map).length, output: result.output };
    }],
    ["read_request", "Read the selection, edit instruction, source range, and repository editorial rules.", object({ requestId: string }, ["requestId"]), input => workspace.readRequestWithRules(input.requestId)],
    ["propose_edit", "Return replacement Markdown for the complete original range in read_request. This only stages a proposal; the user accepts it.", object({ requestId: string, replacement: { type: "string" }, explanation: string }, ["requestId", "replacement", "explanation"]), input => workspace.propose(input)],
    ["report_request", "Answer a selection question, report a failed rewrite, or report a requested GitHub operation's result.", object({ requestId: string, message: string, failed: { type: "boolean" } }, ["requestId", "message"]), input => workspace.report(input)],
    ["change_review_context", "Read the current publication fingerprint, authored file paths and editorial rules before staging tracked suggestions.", object({ spec: string }, ["spec"]), input => workspace.review.changeContext(input.spec)],
    ["read_rule_check", "Read the current rule review batch, its exact checks, source ranges, literal matches and rules.",
        object({ id: string, batch: string }, ["id", "batch"]), input => workspace.review.ruleCheck.read(input.id, input.batch)],
    ["report_rule_check", "Report each assigned check once. The canvas applies verified wording only for an explicitly authorized run.", object({
        id: string, batch: string, notes: { type: "string", maxLength: 8000 },
        results: { type: "array", maxItems: 64, items: object({
            rule: string, section: string, outcome: { enum: ["compliant", "notApplicable", "violation", "decision", "unchecked"] },
            evidence: { ...string, maxLength: 2000 }, excerpt: { ...string, maxLength: 500 },
            appliesTo: { type: "array", minItems: 1, uniqueItems: true, items: string },
            exclusionReason: { ...string, maxLength: 2000 },
        }, ["rule", "section", "outcome", "evidence"]) },
        exceptions: { type: "array", items: object({ id: string, reason: { ...string, maxLength: 1000 } }, ["id", "reason"]) },
        findings: { type: "array", maxItems: 500, items: object({
            ...lineRange, rule: string, original: string, quote: string, impact: string, decision: { type: "boolean" },
            replacement: { type: "string" }, verification: string,
        }, ["file", "first", "last", "rule", "original", "impact"]) },
    }, ["id", "batch", "results", "findings"]), input => workspace.review.ruleCheck.report(input)],
    ["stage_change", "Stage one tracked suggestion without creating a comment or editing source. Group dependent edits only; the user decides each suggestion in the canvas. For related authored files, supply relatedReason.", object({
        spec: string, fingerprint: string, explanation: string, edits: { type: "array", minItems: 1, maxItems: 250, items: documentEdit },
    }, ["spec", "fingerprint", "explanation", "edits"]), input => workspace.review.stageChange(input)],
    ["read_batch", "Read the frozen targets of an editor-started comment batch.", object({ batchId: string }, ["batchId"]), input => workspace.review.readBatch(input.batchId)],
    ["read_followup", "Read accepted edits, other local comments, and approved outstanding changes for a canvas follow-up.",
        object({ spec: string, id: string }, ["spec", "id"]), input => workspace.review.work.read(input)],
    ["report_followup", "Return evidence for fully fixed local comments and verified repairs within an approved apply operation. The canvas validates and applies them locally.", object({
        spec: string, id: string,
        covered: { type: "array", items: object({ key: string, reason: string, evidence: { type: "array", minItems: 1, items: evidence } }, ["key", "reason", "evidence"]) },
        repairs: { type: "array", items: object({ id: string, reason: string, replacements: { type: "array", items: { type: "string" } } }, ["id", "reason"]) },
    }, ["spec", "id", "covered", "repairs"]), input => workspace.review.work.report(input)],
    ["report_batch", "Report one item. The canvas applies verified changes only for an authorized automatic batch; other changes stay staged.", object({
        batchId: string, attempt: string, itemId: string, outcome: { enum: ["edit", "expanded", "reply", "blocked", "rule"] },
        body: string, replacement: { type: "string" },
        rule: object({ group: string, title: string, issue: string, change: string, before: string, after: string }, ["group", "title", "issue", "change", "before", "after"]),
        edits: { type: "array", maxItems: 250, items: documentEdit },
    }, ["batchId", "attempt", "itemId", "outcome", "body"]), input => workspace.review.reportBatch(input)],
];

session = await joinSession({
    canvases: [createCanvas({
        id: "opc-spec-review",
        displayName: "OPC specification review",
        description: "Review publisher-rendered specifications and figures with GitHub PR comments. Pass the session's associated PR URL as prUrl when known.",
        inputSchema: object({ spec: string, prUrl: string }),
        actions: actions.map(([name, description, inputSchema, handler]) => ({
            name, description, inputSchema,
            handler: async ctx => {
                if (!workspace) throw new CanvasError("not_ready", "Open the review canvas first.");
                try { return await handler(ctx.input ?? {}); }
                catch (error) { throw new CanvasError("review_error", error.message); }
            },
        })),
        open: async ctx => {
            workspace ??= await ReviewWorkspace.open(process.cwd(), options => (ctx.session ?? session).send(options));
            const spec = ctx.input?.spec ?? workspace.specs[0]?.name;
            if (!spec) throw new CanvasError("no_specifications", "No source/*/manifest.json specifications found in this session's checkout.");
            workspace.spec(spec);
            let panel = panels.get(ctx.instanceId);
            if (!panel) {
                const sessionTarget = async () => {
                    if (ctx.input?.prUrl) return ctx.input.prUrl;
                    const metadata = await ctx.session?.rpc?.metadata?.snapshot?.();
                    const remote = metadata?.remoteMetadata;
                    if (remote?.pullRequestNumber) {
                        const { owner, name } = remote.repository;
                        return `https://github.com/${owner}/${name}/pull/${remote.pullRequestNumber}`;
                    }
                };
                panel = await startServer(workspace, spec, ctx.instanceId, undefined, sessionTarget);
                panels.set(ctx.instanceId, panel);
            }
            return { title: "OPC specification review", url: panel.url, status: "Local drafts; GitHub writes require explicit actions" };
        },
        onClose: async ctx => {
            const panel = panels.get(ctx.instanceId);
            if (panel) { panels.delete(ctx.instanceId); await panel.close(); }
        },
    })],
});

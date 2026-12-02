import { joinSession, createCanvas, CanvasError } from "@github/copilot-sdk/extension";
import { ReviewWorkspace } from "./workspace.mjs";
import { startServer } from "./server.mjs";

const panels = new Map();
let workspace;
let session;
const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const string = { type: "string", minLength: 1 };
const documentEdit = object({ file: string, before: string, after: { type: "string" }, relatedReason: string }, ["file", "before", "after"]);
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
    ["stage_change", "Stage one tracked suggestion without creating a comment or editing source. Group dependent edits only; the user decides each suggestion in the canvas. For related authored files, supply relatedReason.", object({
        spec: string, fingerprint: string, explanation: string, edits: { type: "array", minItems: 1, maxItems: 250, items: documentEdit },
    }, ["spec", "fingerprint", "explanation", "edits"]), input => workspace.review.stageChange(input)],
    ["read_batch", "Read the frozen targets of an editor-started comment batch.", object({ batchId: string }, ["batchId"]), input => workspace.review.readBatch(input.batchId)],
    ["report_batch", "Stage one item outcome; never apply changes or post a reply.", object({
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
        description: "Review publisher-rendered specifications and figures, propose source edits, and work with GitHub PR comments.",
        inputSchema: object({ spec: string }),
        actions: actions.map(([name, description, inputSchema, handler]) => ({
            name, description, inputSchema,
            handler: async ctx => {
                if (!workspace) throw new CanvasError("not_ready", "Open the review canvas first.");
                try { return await handler(ctx.input ?? {}); }
                catch (error) { throw new CanvasError("review_error", error.message); }
            },
        })),
        open: async ctx => {
            workspace ??= await ReviewWorkspace.open(process.cwd(), options => session.send(options));
            const spec = ctx.input?.spec ?? workspace.specs[0]?.name;
            if (!spec) throw new CanvasError("no_specifications", "No source/*/manifest.json specifications found in this session's checkout.");
            workspace.spec(spec);
            let panel = panels.get(ctx.instanceId);
            if (!panel) {
                panel = await startServer(workspace, spec, ctx.instanceId);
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

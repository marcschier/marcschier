import { RuleEngine } from "./rule-engine.mjs";
import { check } from "./rule-files.mjs";
import { readRules } from "./rules.mjs";

const normalize = value => value.replace(/\r\n?/g, "\n");

export class RuleCheck extends RuleEngine {
    async dispatch(run) {
        const batch = run.batch;
        try {
            await super.dispatch(run);
            if (this.runs.get(run.spec) !== run || run.state !== "running") return;
            await this.ws.send({ mode: "enqueue", prompt: `The reviewer requested a read-only rule check in canvas ${JSON.stringify(run.owner)}.
Use read_rule_check with id ${run.id} and batch ${batch}. ${this.guidance(run)} Stop after reporting this batch; the canvas queues the rest.` });
        } catch (error) {
            if (this.runs.get(run.spec) === run && run.batch === batch && run.state === "running")
                Object.assign(run, { state: "failed", error: error.message });
            throw error;
        }
    }

    applied(job) {
        const run = this.runs.get(job.spec);
        if (!run?.prepared.delete(job.id)) return;
        run.recheck = true;
        run.state = "awaitingRebuild";
    }

    async rebuilt(spec) {
        const run = this.runs.get(spec);
        if (!run?.recheck || !run.owner) return;
        try { await this.start(spec, run.owner, run); }
        catch (error) {
            // A failed review request must not turn a successful Publisher build into a build failure.
            if (this.runs.get(spec) === run) Object.assign(run, { state: "failed", error: error.message });
        }
    }

    async clear(spec) {
        return this.ws.exclusive(() => { this.ws.spec(spec); this.runs.delete(spec); });
    }

    async close(owner) {
        await this.ws.exclusive(() => {
            for (const [spec, run] of this.runs) if (run.owner === owner) this.runs.delete(spec);
        });
    }

    async fix(spec, id) {
        return this.ws.exclusive(async () => {
            const run = this.runs.get(spec);
            check(run?.id === id && run.state === "complete" && !run.staged, "Complete the rule check before preparing fixes.");
            check((await readRules(this.ws.root)).digest === run.rulesHash, "Editorial rules changed. Validate again before preparing fixes.");
            const preview = await this.ws.preview(spec);
            check(preview.fingerprint === run.fingerprint, "The publication changed. Validate again before preparing fixes.");
            const proposals = new Map();
            const pending = this.ws.review.record(spec, false)?.batches.filter(job => run.prepared.has(job.id) && job.state === "complete") ?? [];
            for (const finding of run.findings) if (finding.replacement !== undefined) {
                const { file, first, last, original, replacement, start, end } = finding;
                if (pending.some(job => job.items[0].edits.some(edit => {
                    const current = this.ws.review.projectedDocumentEdit(edit, preview);
                    return current && current.file === file && current.line === first && normalize(current.original) === original &&
                        normalize(current.replacement) === replacement;
                }))) continue;
                const key = JSON.stringify([file, start, end, replacement]);
                const explanation = `${finding.rule}: ${finding.impact}\n\nRegression check: ${finding.verification}`.slice(0, 4000);
                if (!proposals.has(key)) proposals.set(key, { explanation, edits: [{ file, first, last, before: original, after: replacement }] });
            }
            check(proposals.size, "No editorial fixes were proposed. Review decisions and source-only findings separately.");
            const ids = await this.ws.review.stageSuggestions(spec, run.fingerprint, [...proposals.values()], run.rulesHash);
            for (const id of ids) run.prepared.add(id);
            run.staged = ids.length;
            return { count: ids.length };
        });
    }
}

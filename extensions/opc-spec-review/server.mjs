import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { atomic, check, contained, home } from "./workspace.mjs";

const previewCssPath = path.join(home, "preview-light.css");
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".woff2": "font/woff2" };
const exampleMime = { ".json": "application/json; charset=utf-8", ".jsonld": "application/ld+json; charset=utf-8" };
const previewPolicy = "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-same-origin";

async function publishedExample(workspace, relative) {
    const [spec, folder, ...names] = relative.split("/");
    check(folder === "examples" && names.length && [spec, ...names].every(name =>
        name && !name.startsWith(".") && !/[\\:\u0000-\u001f]|[. ]$/.test(name)), "Unsupported preview resource.");
    workspace.spec(spec);
    const root = await realpath(workspace.root);
    const published = path.join(root, "_work", "docs", spec, "examples", ...names);
    const file = await contained(root, path.relative(root, published));
    check(!path.relative(published, file), "Published example paths cannot follow redirects on disk.");
    return file;
}

async function body(req) {
    check(req.headers["content-type"]?.startsWith("application/json"), "JSON content type required.");
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        check(size <= 2_100_000, "Request exceeds 2 MB.");
        chunks.push(chunk);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    check(value && typeof value === "object" && !Array.isArray(value), "Expected a JSON object.");
    return value;
}
export async function startServer(workspace, spec, instanceId, themeFile = path.join(home, "artifacts", "theme.txt"), sessionTarget) {
    const token = randomBytes(32).toString("hex");
    const prefix = `/${token}/`;
    let origin;
    let comparison, comparing, closed = false;
    const pages = new Map();
    const displayCache = new Map();
    function remember(page, composing) {
        for (const [key, previous] of pages) {
            if (key !== composing && (!!previous.base === !!page.base || previous.name !== page.name)) pages.delete(key);
        }
        const key = randomBytes(16).toString("hex");
        pages.set(key, page);
        return key;
    }
    function displayed(input) {
        if (!input.page) return;
        const page = pages.get(input.page);
        check(page && page.name === input.spec && page.fingerprint === input.fingerprint, "The selected page is no longer available. Select the passage again.");
        return page;
    }
    const removeComparison = value => value && rm(value.directory, { recursive: true, force: true });
    const server = createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        try {
            check(req.headers.host === new URL(origin).host, "Invalid Host.");
            const url = new URL(req.url, origin);
            check(url.pathname.startsWith(prefix), "Not found.");
            const route = decodeURIComponent(url.pathname.slice(prefix.length));
            if (route.startsWith("api/")) {
                check(req.method === "POST", "API requires POST.");
                check(req.headers.origin === origin && req.headers["x-review-key"] === token, "Untrusted request origin.");
                const input = await body(req);
                let result;
                switch (route) {
                    case "api/status": {
                        result = await workspace.status();
                        if (input.spec && pages.size) {
                            workspace.spec(input.spec);
                            result.fingerprint = workspace.hashInputs(await workspace.fingerprintInputs(input.spec, displayCache));
                        }
                        break;
                    }
                    case "api/theme": {
                        if (Object.hasOwn(input, "theme")) {
                            check(input.theme === "light" || input.theme === "dark", "Expected light or dark appearance.");
                            await mkdir(path.dirname(themeFile), { recursive: true });
                            await atomic(themeFile, input.theme);
                            result = input.theme;
                        } else {
                            try { result = await readFile(themeFile, "utf8"); }
                            catch (error) { if (error.code !== "ENOENT") throw error; result = "light"; }
                            check(result === "light" || result === "dark", "Saved appearance is invalid.");
                        }
                        break;
                    }
                    case "api/build": {
                        const page = await workspace.build(input.spec, instanceId);
                        result = { ...page, page: remember(page, input.composing) };
                        break;
                    }
                    case "api/preview": result = await workspace.preview(input.spec); break;
                    case "api/base-diff": {
                        check(!comparing, "A PR base comparison is already rendering.");
                        comparing = (async () => {
                            const next = await workspace.buildBaseDiff(input.spec);
                            if (closed) { await removeComparison(next); return null; }
                            const previous = comparison;
                            comparison = { ...next, key: randomBytes(16).toString("hex") };
                            await removeComparison(previous);
                            return { base: next.base, fingerprint: next.fingerprint, page: remember(next, input.composing),
                                url: `${prefix}base-diff/${comparison.key}/${next.relative.split("/").map(encodeURIComponent).join("/")}` };
                        })();
                        try { result = await comparing; }
                        finally { comparing = null; }
                        break;
                    }
                    case "api/selection": result = await workspace.selection(input); break;
                    case "api/inline-edit": result = await workspace.saveInlineEdit(input); break;
                    case "api/edit": result = await workspace.createEdit(input, instanceId); break;
                    case "api/question": result = await workspace.createQuestion(input, instanceId); break;
                    case "api/request": result = workspace.readRequest(input.id); break;
                    case "api/decide": check(typeof input.accept === "boolean", "Expected accept flag."); result = await workspace.decide(input.id, input.accept); break;
                    case "api/change-decide": check(typeof input.accept === "boolean", "Expected accept flag."); result = await workspace.review.decideChange(input); break;
                    case "api/changes-plan": result = workspace.review.bulkPlan(input.spec); break;
                    case "api/changes-apply": result = await workspace.review.applyAllChanges(input, instanceId); break;
                    case "api/auto-address": result = await workspace.review.work.watch(input.spec, instanceId, input.enabled); break;
                    case "api/followup-cancel": result = await workspace.review.work.cancel(input.spec, input.id); break;
                    case "api/undo": result = await workspace.undo(); break;
                    case "api/operation": result = await workspace.agentOperation(input, instanceId); break;
                    case "api/review": {
                        const page = pages.get(input.page);
                        result = await workspace.review.ruleSnapshot(input.spec, page?.name === input.spec ? page : undefined);
                        result.work.owned = !result.work.owner || result.work.owner === instanceId;
                        break;
                    }
                    case "api/rule-check-start":
                        await workspace.review.ruleCheck.start(input.spec, instanceId, undefined, { automatic: input.automatic });
                        break;
                    case "api/rule-check-pause": await workspace.review.ruleCheck.pause(input.spec, input.id); break;
                    case "api/rule-check-resume":
                        await workspace.review.ruleCheck.resume(input.spec, input.id, instanceId, input.automatic);
                        break;
                    case "api/rule-check-coverage": result = workspace.review.ruleCheck.coverage(input.spec, input.id, input.rule); break;
                    case "api/rule-check-clear": result = await workspace.review.ruleCheck.clear(input.spec); break;
                    case "api/rule-check-fix": result = await workspace.review.ruleCheck.fix(input.spec, input.id); break;
                    case "api/review-refresh": result = await workspace.review.refresh(input.spec); break;
                    case "api/review-auto-link": result = await workspace.review.autoLink(input.spec, sessionTarget); break;
                    case "api/review-discover": result = await workspace.review.discover(input.spec); break;
                    case "api/review-link": result = await workspace.review.link(input.spec, input.target); break;
                    case "api/review-open": result = await workspace.review.prepareOpening(input.base); break;
                    case "api/review-viewer": result = await workspace.review.github.viewer(); break;
                    case "api/thread-create": result = await workspace.review.saveDraft(input, displayed(input)); break;
                    case "api/thread-update": result = await workspace.review.updateDraft(input, displayed(input)); break;
                    case "api/comment-preferences": result = await workspace.review.commentPreferences(input); break;
                    case "api/thread-rule": result = await workspace.review.markRule(input); break;
                    case "api/thread-reply": result = await workspace.review.reply(input); break;
                    case "api/thread-resolve": result = await workspace.review.resolve(input); break;
                    case "api/stage-all": result = await workspace.review.stageAll(input.spec); break;
                    case "api/review-submission": result = await workspace.review.submission(input.spec); break;
                    case "api/review-submit": result = await workspace.review.submit(input); break;
                    case "api/note-preview": result = await workspace.review.notePreview(input.spec, input.id); break;
                    case "api/note-post": result = await workspace.review.postNote(input); break;
                    case "api/batch-start": result = await workspace.review.startBatch(input, instanceId); break;
                    case "api/batch-cancel": result = await workspace.review.cancelBatch(input.id); break;
                    case "api/batch-apply": result = await workspace.review.applyBatch(input); break;
                    case "api/batch-ready": result = await workspace.review.readyReplies(input.id); break;
                    case "api/batch-reply": result = await workspace.review.sendReplies(input); break;
                    default: throw new Error("Unknown API endpoint.");
                }
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(result ?? null));
                return;
            }
            check(req.method === "GET", "Method not allowed.");
            let file, type;
            const isComparison = route.startsWith("base-diff/");
            if (route.startsWith("render/")) {
                const relative = route.slice("render/".length);
                const extension = path.extname(relative).toLowerCase();
                type = exampleMime[extension] ?? mime[extension];
                check(type, "Unsupported preview resource.");
                file = exampleMime[extension] ? await publishedExample(workspace, relative) :
                    await contained(path.join(workspace.root, "_work", "docs"), relative);
                res.setHeader("Content-Security-Policy", previewPolicy);
            } else if (isComparison) {
                const current = comparison;
                const routePrefix = current && `base-diff/${current.key}/`;
                check(routePrefix && route.startsWith(routePrefix), "PR base comparison is no longer available.");
                const relative = route.slice(routePrefix.length), extension = path.extname(relative).toLowerCase();
                type = mime[extension];
                check(type && extension !== ".js" && (extension !== ".html" || relative === current.relative), "Unsupported PR base resource.");
                file = await contained(current.docs, relative);
                res.setHeader("Content-Security-Policy", previewPolicy);
            } else {
                check(["", "index.html", "app.js", "review-ui.js", "tracked-ui.js", "rule-check-ui.js", "style.css"].includes(route), "Not found.");
                file = path.join(home, route || "index.html");
                res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'");
            }
            res.setHeader("Content-Type", type ?? mime[path.extname(file)]);
            if ((route.startsWith("render/") || isComparison) && path.extname(file).toLowerCase() === ".html") {
                const page = pages.get(url.searchParams.get("page"));
                const cached = page && route === `render/${page.name}/index.html` && page.html;
                const [html, css] = await Promise.all([cached || readFile(file, "utf8"), readFile(previewCssPath, "utf8")]);
                const style = `<style id="review-preview-light">${css}</style>`;
                // Apply before first paint, without changing generated files or enabling scripts.
                res.end(/<\/head\s*>/i.test(html) ? html.replace(/<\/head\s*>/i, `${style}</head>`) : style + html);
            } else res.end(await readFile(file));
        } catch (error) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: error.message }));
        }
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
    });
    origin = `http://127.0.0.1:${server.address().port}`;
    return {
        url: `${origin}${prefix}?spec=${encodeURIComponent(spec)}`,
        close: async () => {
            closed = true;
            await workspace.review.ruleCheck.close(instanceId);
            await workspace.review.work.close(instanceId);
            await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
            await removeComparison(comparison);
            await Promise.allSettled([comparing]);
        },
    };
}

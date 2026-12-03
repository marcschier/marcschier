import { addedLines, check, parseTarget } from "./workspace.mjs";

export const prKey = pr => `${pr.repo.toLowerCase()}#${pr.number}`;
export const revision = pr => `${pr.head}:${pr.baseHead}`;
export const marker = id => `<!-- opc-review:${id} -->`;
const strip = body => (body ?? "").replace(/\n\n<!-- opc-review:[\w-]+ -->$/, "");
const tag = body => (body ?? "").match(/\n\n<!-- opc-review:([\w-]+) -->$/)?.[1];
const commentFields = "id databaseId body url createdAt updatedAt author { login } pullRequestReview { state }";
const rootFields = `comments(first:1) { nodes { ${commentFields} } pageInfo { hasNextPage endCursor } }`;
const resolutionFields = "id isResolved viewerCanResolve viewerCanUnresolve";
const threadFields = `${resolutionFields} path line originalLine startLine originalStartLine diffSide isOutdated ${rootFields}`;

function threadResolution({ isResolved, viewerCanResolve, viewerCanUnresolve }) {
    return { resolved: isResolved, canResolve: viewerCanResolve, canUnresolve: viewerCanUnresolve };
}

function comment(value) {
    return { id: value.id, databaseId: value.databaseId, body: strip(value.body), marker: tag(value.body), url: value.url,
        author: value.author?.login, created: value.createdAt, updated: value.updatedAt };
}
function restComment(value) {
    return { id: value.id, body: strip(value.body), marker: tag(value.body), author: value.user?.login,
        url: value.html_url, created: value.created_at, state: value.state };
}

export class GitHubReview {
    constructor(workspace) {
        this.ws = workspace;
        this.bulkEnabled = process.env.OPC_REVIEW_ENABLE_BULK_SUBMIT === "1";
    }

    async graph(query, variables) {
        const reply = await this.ws.api("graphql", { query, variables });
        check(!reply.errors?.length, reply.errors?.map(error => error.message).join("; ") || "GitHub GraphQL request failed.");
        check(reply.data, "GitHub returned no GraphQL data.");
        return reply.data;
    }

    async pull(target, { open = true, readLinked = false } = {}) {
        const origin = await this.ws.github();
        if (!target) {
            const { pr } = await this.ws.prInfo();
            if (!pr) return null;
            target = { repo: origin, pr: pr.number };
        } else if (typeof target === "string") {
            target = parseTarget(target);
        }
        check(target.pr, "Enter a full GitHub PR URL, including its number.");
        const data = await this.ws.api(`repos/${target.repo}/pulls/${target.pr}`);
        const pr = { repo: data.base.repo.full_name, number: data.number, id: data.node_id, title: data.title, url: data.html_url,
            state: data.state, merged: data.merged === true, head: data.head.sha, headRepo: data.head.repo?.full_name,
            headRef: data.head.ref, base: data.base.ref, baseHead: data.base.sha };
        check(prKey(pr) === `${target.repo.toLowerCase()}#${target.pr}`, "GitHub returned a different PR.");
        const sameOrigin = pr.headRepo?.toLowerCase() === origin.toLowerCase();
        const sameBranch = pr.headRef === this.ws.branch;
        const readOnlyAlias = readLinked && !open && sameOrigin && !sameBranch;
        check(readOnlyAlias || sameBranch && (sameOrigin || !open && pr.state !== "open" && !pr.headRepo),
            "This PR's head repository or branch does not match the checkout.");
        if (readOnlyAlias) {
            const head = (await this.ws.command("git", ["rev-parse", "HEAD"])).trim();
            check(head && head === pr.head, "This checkout must be at the exact live PR head to refresh from a different branch.");
            pr.readOnly = true;
        }
        check(!open || pr.state === "open", "This PR is closed or merged. Its history remains available, but you cannot post from this review.");
        return pr;
    }

    async viewer() { return (await this.ws.api("user")).login; }

    async discussion(pr) {
        const prefix = `repos/${pr.repo}`;
        const [threads, conversation, reviews] = await Promise.all([
            this.threads(pr),
            this.ws.pages(`${prefix}/issues/${pr.number}/comments`),
            this.ws.pages(`${prefix}/pulls/${pr.number}/reviews`),
        ]);
        return { pr, threads, conversation: conversation.map(restComment),
            reviews: reviews.filter(item => strip(item.body).trim() && item.state !== "PENDING").map(restComment) };
    }

    async threads(pr) {
        const result = [];
        for (let cursor = null; ;) {
            const data = await this.graph(`query($id:ID!,$cursor:String) {
                node(id:$id) { ... on PullRequest { reviewThreads(first:50, after:$cursor) {
                    nodes { ${threadFields} } pageInfo { hasNextPage endCursor } } } }
            }`, { id: pr.id, cursor });
            check(data.node?.reviewThreads, "GitHub did not return review threads for this PR.");
            const page = data.node.reviewThreads;
            for (const thread of page.nodes) {
                const comments = [...thread.comments.nodes];
                for (let next = thread.comments.pageInfo; next.hasNextPage;) {
                    const data = await this.graph(`query($id:ID!,$cursor:String) {
                        node(id:$id) { ... on PullRequestReviewThread { comments(first:50, after:$cursor) {
                            nodes { ${commentFields} } pageInfo { hasNextPage endCursor } } } }
                    }`, { id: thread.id, cursor: next.endCursor });
                    const replies = data.node.comments;
                    comments.push(...replies.nodes);
                    next = replies.pageInfo;
                }
                if (!comments.length || comments[0].pullRequestReview?.state === "PENDING") continue;
                const root = comment(comments[0]), replies = comments.slice(1).filter(item => item.pullRequestReview?.state !== "PENDING").map(comment);
                result.push({ ...root, id: thread.id, commentId: root.id, rootId: root.databaseId, replies,
                    path: thread.path, line: thread.line, originalLine: thread.originalLine, startLine: thread.startLine,
                    originalStartLine: thread.originalStartLine, side: thread.diffSide, outdated: thread.isOutdated,
                    ...threadResolution(thread) });
            }
            if (!page.pageInfo.hasNextPage) return result;
            cursor = page.pageInfo.endCursor;
        }
    }

    async eligible(pr, anchors) {
        const [head, files] = await Promise.all([
            this.ws.command("git", ["rev-parse", "HEAD"]),
            this.ws.pages(`repos/${pr.repo}/pulls/${pr.number}/files`),
        ]);
        const result = [];
        const inputs = new Map(), checked = new Map();
        for (const anchor of anchors) {
            const { file, line } = anchor;
            let reason;
            if (!file || anchor.confidence !== "exact") reason = "This selection is not an exact authored Markdown range.";
            else if (head.trim() !== pr.head || anchor.head !== pr.head) reason = "The selected revision differs from the open PR head. Re-anchor against the current PR head.";
            else if (anchor.endLine !== line) reason = "Multiline submission has not been enabled; re-anchor or use a conversation note.";
            else {
                if (!inputs.has(anchor.spec)) {
                    inputs.set(anchor.spec, await this.ws.fingerprint(anchor.spec));
                }
                if (inputs.get(anchor.spec) !== anchor.fingerprint) reason = "Publication inputs changed. Rebuild and re-anchor before submitting.";
                else {
                    if (!checked.has(file)) {
                        const diffFile = files.find(item => item.filename === file);
                        const added = diffFile?.status !== "renamed" && diffFile?.status !== "removed" && diffFile?.patch
                            ? addedLines(diffFile.patch) : new Set();
                        // Missing/truncated patches cannot prove a stable coordinate.
                        const verified = !!diffFile && Number.isInteger(diffFile.additions) && added.size === diffFile.additions;
                        const local = verified ? await this.ws.source(file) : null;
                        const committed = verified ? await this.ws.command("git", ["show", `${pr.head}:${file}`]) : null;
                        checked.set(file, { added, verified, local, committed });
                    }
                    const candidate = checked.get(file);
                    if (!candidate.verified || !candidate.added.has(line)) reason = "This line is not a verified added line in the PR diff.";
                    else if (candidate.local.replaceAll("\r\n", "\n") !== candidate.committed.replaceAll("\r\n", "\n")) reason = "The source file differs from the PR revision.";
                }
            }
            result.push(reason ? { reason } : { path: file, line, side: "RIGHT" });
        }
        return result;
    }

    async submit(pr, operation, entries) {
        check(this.bulkEnabled, "Bulk inline submission is disabled until verified on a disposable PR. Local drafts are retained.");
        const data = await this.graph(`mutation($input:AddPullRequestReviewInput!) {
            addPullRequestReview(input:$input) { pullRequestReview { id state } }
        }`, { input: { pullRequestId: pr.id, commitOID: pr.head, event: "COMMENT", clientMutationId: operation,
            threads: entries.map(({ placement, body, writeId }) => ({ ...placement, body: `${body}\n\n${marker(writeId)}` })) } });
        const review = data.addPullRequestReview?.pullRequestReview;
        check(review?.id && review.state === "COMMENTED", "GitHub did not confirm a submitted comment review.");
        return review.id;
    }

    async inline(pr, placement, body, id) {
        return restComment(await this.ws.api(`repos/${pr.repo}/pulls/${pr.number}/comments`, {
            ...placement, commit_id: pr.head, body: `${body}\n\n${marker(id)}`,
        }));
    }

    async note(pr, body, id) {
        return restComment(await this.ws.api(`repos/${pr.repo}/issues/${pr.number}/comments`, { body: `${body}\n\n${marker(id)}` }));
    }

    async reply(pr, thread, body, id) {
        check(Number.isInteger(thread.rootId), "GitHub did not provide a top-level review comment ID.");
        return restComment(await this.ws.api(`repos/${pr.repo}/pulls/${pr.number}/comments/${thread.rootId}/replies`, { body: `${body}\n\n${marker(id)}` }));
    }

    async resolutionTarget(pr, id) {
        const { node } = await this.graph(`query($id:ID!) {
            node(id:$id) { ... on PullRequestReviewThread {
                ${resolutionFields} pullRequest { id } comments(first:1) { nodes { pullRequestReview { state } } }
            } }
        }`, { id });
        const root = node?.comments?.nodes?.[0];
        check(node?.id === id && node.pullRequest?.id === pr.id && root && root.pullRequestReview?.state !== "PENDING",
            "The thread is not on the linked PR.");
        return { id, ...threadResolution(node) };
    }

    async resolution(thread, resolved) {
        check(resolved ? thread.canResolve : thread.canUnresolve, "Your GitHub account cannot change this thread's resolution.");
        const verb = resolved ? "resolveReviewThread" : "unresolveReviewThread";
        const data = await this.graph(`mutation($id:ID!) { ${verb}(input:{threadId:$id}) { thread { ${resolutionFields} } } }`, { id: thread.id });
        const updated = data[verb]?.thread;
        check(updated?.id === thread.id && updated.isResolved === resolved, "GitHub did not confirm the requested thread state.");
        return threadResolution(updated);
    }
}

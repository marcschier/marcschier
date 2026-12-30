import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import path from "node:path";

export const digest = text => createHash("sha256").update(text).digest("hex");
export function check(condition, message) { if (!condition) throw new Error(message); }
export async function contained(root, relative) {
    check(typeof relative === "string" && relative.length > 0 && !path.isAbsolute(relative) && !relative.includes("\0"), "Invalid relative path.");
    const base = await realpath(root);
    const target = await realpath(path.resolve(base, relative));
    const rel = path.relative(base, target);
    check(rel && !rel.startsWith("..") && !path.isAbsolute(rel), "Path escapes the permitted directory.");
    return target;
}

export async function fingerprintInputs(root, specName, displayCache) {
    const entries = new Map();
    // Only the reader's change indicator may reuse a digest. Edit checks always read the bytes.
    const add = async (relative, file) => {
        if (!displayCache) { entries.set(relative, digest(await readFile(file))); return; }
        const { size, mtimeMs, ctimeMs, ino } = await lstat(file);
        const stamp = `${size}:${mtimeMs}:${ctimeMs}:${ino}`;
        let entry = displayCache.get(relative);
        if (entry?.stamp !== stamp) {
            entry = { stamp, hash: digest(await readFile(file)) };
            displayCache.set(relative, entry);
        }
        entries.set(relative, entry.hash);
    };
    const visit = async (directory, prefix) => {
        check(!(await lstat(directory)).isSymbolicLink(), `Preview input cannot be a symbolic link: ${prefix}`);
        for (const entry of await readdir(directory, { withFileTypes: true })) {
            check(!entry.isSymbolicLink(), `Preview input cannot be a symbolic link: ${entry.name}`);
            const relative = `${prefix}/${entry.name}`;
            if (entry.isDirectory()) await visit(path.join(directory, entry.name), relative);
            else if (entry.isFile()) await add(relative, path.join(directory, entry.name));
        }
    };
    await visit(path.join(root, "source", specName), `source/${specName}`);
    for (const entry of await readdir(path.join(root, "source"), { withFileTypes: true })) {
        if (entry.isFile()) await add(`source/${entry.name}`, path.join(root, "source", entry.name));
    }
    for (const directory of ["model", ".config"]) {
        try { await visit(path.join(root, directory), directory); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    return entries;
}

export function hashInputs(entries) {
    return digest([...entries].map(([file, hash]) => `${file}:${hash}`).sort().join("\n"));
}

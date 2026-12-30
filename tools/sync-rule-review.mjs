// The marketplace and canvas installer each ship just one directory.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = path.join(root, "extensions", "opc-spec-review");
const target = path.join(root, "skills", "opc-rule-review", "scripts", "shared");
const verify = process.argv.includes("--check");
if (!verify) await mkdir(target, { recursive: true });
for (const file of ["rule-engine.mjs", "rule-files.mjs", "rule-scope.mjs", "rules.mjs"]) {
    const contents = (await readFile(path.join(source, file), "utf8")).replaceAll("\r\n", "\n");
    const bundled = path.join(target, file);
    if (!verify) await writeFile(bundled, contents);
    else if ((await readFile(bundled, "utf8")).replaceAll("\r\n", "\n") !== contents)
        throw new Error(`${file} differs from the canvas. Run node tools/sync-rule-review.mjs.`);
}

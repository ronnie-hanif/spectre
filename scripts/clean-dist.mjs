// Remove every package's dist/ in one process (lean loop 8).
// Replaces `pnpm -r exec rm -rf dist`, which spawned a pnpm exec + shell
// per package (~4.4 s) to delete the same directories.
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = path.join(root, "packages");
for (const name of fs.readdirSync(packagesDir)) {
  const dist = path.join(packagesDir, name, "dist");
  fs.rmSync(dist, { recursive: true, force: true });
}

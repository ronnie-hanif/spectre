import * as fs from "fs";
import * as path from "path";

export type JailResult =
  | { ok: true; absolute: string; relative: string }
  | { ok: false; error: string };

/**
 * Resolve a path strictly inside the project workspace.
 * Rejects absolute escapes, `..` traversal, and symlink escapes.
 */
export function jailPath(projectDir: string, filePath: string): JailResult {
  if (!filePath || !filePath.trim()) {
    return { ok: false, error: "Empty path" };
  }

  const root = path.resolve(projectDir);
  const requested = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(root, filePath);

  if (!isInside(root, requested)) {
    return {
      ok: false,
      error:
        `PATH JAIL: '${filePath}' resolves outside the workspace (${root}). ` +
        `Use a path relative to the project root.`,
    };
  }

  // If the path (or an ancestor) is a symlink, realpath must stay inside root.
  try {
    const realRoot = fs.realpathSync(root);
    let probe = requested;
    // Walk up until something exists so realpath can resolve symlinks
    while (!fs.existsSync(probe) && probe !== path.dirname(probe)) {
      probe = path.dirname(probe);
    }
    if (fs.existsSync(probe)) {
      const realProbe = fs.realpathSync(probe);
      if (!isInside(realRoot, realProbe) && realProbe !== realRoot) {
        return {
          ok: false,
          error:
            `PATH JAIL: '${filePath}' escapes the workspace via symlink ` +
            `(${realProbe} is outside ${realRoot}).`,
        };
      }
      // If requested exists, also check its realpath
      if (fs.existsSync(requested)) {
        const realRequested = fs.realpathSync(requested);
        if (!isInside(realRoot, realRequested) && realRequested !== realRoot) {
          return {
            ok: false,
            error:
              `PATH JAIL: '${filePath}' real path escapes the workspace ` +
              `(${realRequested}).`,
          };
        }
        // Rebase onto the caller's root (not realRoot) so callers computing
        // path.relative(projectDir, absolute) stay consistent — e.g. macOS
        // /var → /private/var would otherwise yield "../../private/...".
        const relative = path.relative(realRoot, realRequested) || ".";
        return { ok: true, absolute: path.join(root, relative), relative };
      }
    }
  } catch (err: any) {
    return {
      ok: false,
      error: `PATH JAIL: could not resolve '${filePath}': ${err.message}`,
    };
  }

  const relative = path.relative(root, requested) || ".";
  if (relative.startsWith("..")) {
    return {
      ok: false,
      error: `PATH JAIL: '${filePath}' escapes the workspace.`,
    };
  }
  return { ok: true, absolute: requested, relative };
}

function isInside(root: string, candidate: string): boolean {
  const r = path.resolve(root);
  const c = path.resolve(candidate);
  return c === r || c.startsWith(r + path.sep);
}

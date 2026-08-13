import chalk from "chalk";

// ─── Types ────────────────────────────────────────────────────────────────────

export type KeyName =
  | "up" | "down" | "left" | "right"
  | "enter" | "return" | "space"
  | "escape" | "ctrl-c" | "ctrl-d" | "ctrl-z"
  | "backspace" | "delete" | "tab"
  | string; // single printable char

export interface Key {
  name: KeyName;
  raw: string;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
}

// ─── Raw keypress reader ──────────────────────────────────────────────────────
// Reads a single keypress in raw mode — no Enter required.
// Supports full escape sequence parsing for arrows, fn keys, etc.

export function readKey(): Promise<Key> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw ?? false;

    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding("utf-8");

    const handler = (data: string) => {
      stdin.setRawMode?.(!wasRaw ? false : true);
      if (!wasRaw) stdin.pause();
      stdin.off("data", handler);
      resolve(parseKey(data));
    };

    stdin.once("data", handler);
  });
}

// ─── Key parser ───────────────────────────────────────────────────────────────

function parseKey(raw: string): Key {
  // Ctrl+C / Ctrl+D / Ctrl+Z
  if (raw === "\x03") return { name: "ctrl-c", raw, ctrl: true, shift: false, meta: false };
  if (raw === "\x04") return { name: "ctrl-d", raw, ctrl: true, shift: false, meta: false };
  if (raw === "\x1A") return { name: "ctrl-z", raw, ctrl: true, shift: false, meta: false };

  // Escape
  if (raw === "\x1b") return { name: "escape", raw, ctrl: false, shift: false, meta: false };

  // Enter / Return
  if (raw === "\r" || raw === "\n") return { name: "enter", raw, ctrl: false, shift: false, meta: false };

  // Space
  if (raw === " ") return { name: "space", raw, ctrl: false, shift: false, meta: false };

  // Backspace
  if (raw === "\x7f" || raw === "\x08") return { name: "backspace", raw, ctrl: false, shift: false, meta: false };

  // Tab
  if (raw === "\t") return { name: "tab", raw, ctrl: false, shift: false, meta: false };

  // Escape sequences (arrows, fn keys, etc.)
  if (raw.startsWith("\x1b[")) {
    const seq = raw.slice(2);
    if (seq === "A") return { name: "up",    raw, ctrl: false, shift: false, meta: false };
    if (seq === "B") return { name: "down",  raw, ctrl: false, shift: false, meta: false };
    if (seq === "C") return { name: "right", raw, ctrl: false, shift: false, meta: false };
    if (seq === "D") return { name: "left",  raw, ctrl: false, shift: false, meta: false };
    if (seq === "3~") return { name: "delete", raw, ctrl: false, shift: false, meta: false };
    if (seq === "1;5A") return { name: "up",    raw, ctrl: true,  shift: false, meta: false };
    if (seq === "1;5B") return { name: "down",  raw, ctrl: true,  shift: false, meta: false };
  }

  // Ctrl+letter
  const ctrlCode = raw.charCodeAt(0);
  if (ctrlCode >= 1 && ctrlCode <= 26) {
    const letter = String.fromCharCode(ctrlCode + 96);
    return { name: `ctrl-${letter}`, raw, ctrl: true, shift: false, meta: false };
  }

  // Regular printable character
  return {
    name: raw.toLowerCase(),
    raw,
    ctrl: false,
    shift: raw !== raw.toLowerCase(),
    meta: false,
  };
}

// ─── Select prompt ────────────────────────────────────────────────────────────
// Arrow-key navigable list. j/k also work. Enter selects. q/Esc cancels.

export interface SelectOption<T> {
  label: string;
  hint?: string;
  value: T;
  danger?: boolean;
}

export async function select<T>(
  options: SelectOption<T>[],
  opts: { title?: string; initialIndex?: number } = {}
): Promise<T | null> {
  let cursor = opts.initialIndex ?? 0;
  const renderList = () => {
    process.stdout.write("\x1B[?25l"); // hide cursor
    // Move up to redraw if not first render
    options.forEach(() => process.stdout.write("\x1B[1A\x1B[2K"));
    // Redraw
    options.forEach((opt, i) => {
      const active = i === cursor;
      const prefix = active
        ? chalk.hex("#1D9E75")("  ❯ ")
        : "    ";
      const label = active
        ? chalk.hex("#F1EFE8").bold(opt.label)
        : opt.danger
        ? chalk.hex("#888780")(opt.label)
        : chalk.hex("#888780")(opt.label);
      const hint = opt.hint
        ? "  " + chalk.hex("#5F5E5A")(opt.hint)
        : "";
      process.stdout.write(prefix + label + hint + "\n");
    });
  };

  // Initial render
  if (opts.title) {
    console.log("  " + chalk.hex("#888780")(opts.title));
    console.log();
  }
  options.forEach((opt, i) => {
    const active = i === cursor;
    const prefix = active ? chalk.hex("#1D9E75")("  ❯ ") : "    ";
    const label = active ? chalk.hex("#F1EFE8").bold(opt.label) : chalk.hex("#888780")(opt.label);
    const hint = opt.hint ? "  " + chalk.hex("#5F5E5A")(opt.hint) : "";
    process.stdout.write(prefix + label + hint + "\n");
  });

  process.stdout.write(
    "\n  " + chalk.hex("#5F5E5A")("↑↓ / jk  navigate   enter  select   q  cancel") + "\n"
  );

  // Input loop
  while (true) {
    const key = await readKey();

    if (key.name === "ctrl-c" || key.name === "q" || key.name === "escape") {
      process.stdout.write("\x1B[?25h"); // show cursor
      console.log();
      return null;
    }

    if (key.name === "up"   || key.name === "k") cursor = Math.max(0, cursor - 1);
    if (key.name === "down" || key.name === "j") cursor = Math.min(options.length - 1, cursor + 1);
    if (key.name === "g") cursor = 0;
    if (key.name === "G") cursor = options.length - 1;

    if (key.name === "enter" || key.name === "space") {
      process.stdout.write("\x1B[?25h");
      // Clear the hint line + options
      process.stdout.write("\x1B[1A\x1B[2K"); // hint line
      options.forEach(() => process.stdout.write("\x1B[1A\x1B[2K"));
      if (opts.title) {
        process.stdout.write("\x1B[1A\x1B[2K");
        process.stdout.write("\x1B[1A\x1B[2K");
      }
      const chosen = options[cursor];
      console.log(
        "  " + chalk.hex("#1D9E75")("❯") + " " +
        chalk.hex("#F1EFE8")(chosen.label)
      );
      return chosen.value;
    }

    renderList();
  }
}

// ─── Confirm prompt ───────────────────────────────────────────────────────────
// Single keypress: y/n, Enter=default, Esc=cancel=no
// Shows [Y/n] or [y/N] depending on default.

export async function confirm(
  message: string,
  opts: { default?: boolean; danger?: boolean } = {}
): Promise<boolean> {
  const defaultVal = opts.default ?? true;
  const yLabel = defaultVal ? "Y" : "y";
  const nLabel = defaultVal ? "n" : "N";
  const hint = opts.danger
    ? chalk.hex("#E24B4A")(`[${yLabel}/${nLabel}]`)
    : chalk.hex("#888780")(`[${yLabel}/${nLabel}]`);

  process.stdout.write(
    "  " + chalk.hex("#F1EFE8")(message) + "  " + hint + "  "
  );

  const key = await readKey();
  const char = key.name.toLowerCase();

  let result: boolean;
  if (key.name === "escape" || key.name === "ctrl-c" || char === "q") {
    result = false;
  } else if (char === "y") {
    result = true;
  } else if (char === "n") {
    result = false;
  } else if (key.name === "enter") {
    result = defaultVal;
  } else {
    result = defaultVal;
  }

  // Overwrite the prompt line with the answer
  process.stdout.write("\r\x1B[2K");
  const answerColor = result ? chalk.hex("#1D9E75") : chalk.hex("#888780");
  console.log(
    "  " + chalk.hex("#888780")(message) + "  " + answerColor(result ? "yes" : "no")
  );

  if (key.name === "ctrl-c") process.exit(0);
  return result;
}

// ─── Plan approval prompt ─────────────────────────────────────────────────────
// a=approve  e=edit  x/Esc/q=abort
// Inline single keypress — no Enter needed.

export type PlanKey = "approve" | "edit" | "abort";

export async function planPrompt(opts: { autoApprove?: boolean } = {}): Promise<PlanKey> {
  if (opts.autoApprove) {
    console.log(
      "  " + chalk.hex("#639922")("✓") +
      "  " + chalk.hex("#888780")("Low-impact plan — auto-approved")
    );
    return "approve";
  }

  process.stdout.write(
    "  " +
    chalk.hex("#1D9E75")("a") + chalk.hex("#5F5E5A")("pprove") + "   " +
    chalk.hex("#EF9F27")("e") + chalk.hex("#5F5E5A")("dit") + "   " +
    chalk.hex("#E24B4A")("x") + chalk.hex("#5F5E5A")("/esc  abort") +
    "  "
  );

  while (true) {
    const key = await readKey();
    const ch = key.name.toLowerCase();

    if (ch === "a" || key.name === "enter") {
      process.stdout.write("\r\x1B[2K");
      console.log("  " + chalk.hex("#1D9E75")("✓") + "  " + chalk.hex("#888780")("Plan approved"));
      return "approve";
    }
    if (ch === "e") {
      process.stdout.write("\r\x1B[2K");
      console.log("  " + chalk.hex("#EF9F27")("~") + "  " + chalk.hex("#888780")("Edit plan and re-run"));
      return "edit";
    }
    if (ch === "x" || key.name === "escape" || ch === "q" || key.name === "ctrl-c") {
      process.stdout.write("\r\x1B[2K");
      console.log("  " + chalk.hex("#E24B4A")("✗") + "  " + chalk.hex("#888780")("Aborted"));
      if (key.name === "ctrl-c") process.exit(0);
      return "abort";
    }
  }
}

// ─── Diff decision prompt ─────────────────────────────────────────────────────
// y/a=accept  n/d=reject  A=accept-all  D=reject-all  ?=show help
// Designed so muscle memory from git add -p works immediately.

export type DiffKey = "accept" | "reject" | "accept-all" | "reject-all";

export async function diffPrompt(opts: {
  isLast: boolean;
  hasCritical: boolean;
}): Promise<DiffKey> {
  const helpLine =
    chalk.hex("#1D9E75")("y") + chalk.hex("#5F5E5A")("es  ") +
    chalk.hex("#E24B4A")("n") + chalk.hex("#5F5E5A")("o  ") +
    (!opts.isLast
      ? chalk.hex("#1D9E75")("A") + chalk.hex("#5F5E5A")("ll  ") +
        chalk.hex("#E24B4A")("D") + chalk.hex("#5F5E5A")("rop all  ")
      : "") +
    chalk.hex("#5F5E5A")("?  help");

  if (opts.hasCritical) {
    process.stdout.write(
      "\n  " +
      chalk.bgHex("#3D1414").hex("#F09595")(" ⚑ CRITICAL ") +
      chalk.hex("#888780")("  ") +
      helpLine + "  "
    );
  } else {
    process.stdout.write("\n  " + helpLine + "  ");
  }

  while (true) {
    const key = await readKey();
    const ch = key.raw;

    // Accept: y / a / enter / space  (mirrors git add -p)
    if (ch === "y" || ch === "a" || key.name === "enter" || key.name === "space") {
      process.stdout.write("\r\x1B[2K");
      console.log("  " + chalk.hex("#1D9E75")("✓") + "  " + chalk.hex("#888780")("accepted"));
      return "accept";
    }
    // Reject: n / d (mirrors git add -p)
    if (ch === "n" || ch === "d") {
      process.stdout.write("\r\x1B[2K");
      console.log("  " + chalk.hex("#E24B4A")("✗") + "  " + chalk.hex("#888780")("rejected"));
      return "reject";
    }
    // Accept all: A (shift)
    if (ch === "A" && !opts.isLast) {
      process.stdout.write("\r\x1B[2K");
      console.log("  " + chalk.hex("#1D9E75")("✓") + "  " + chalk.hex("#888780")("accepted all remaining"));
      return "accept-all";
    }
    // Drop all: D (shift)
    if (ch === "D" && !opts.isLast) {
      process.stdout.write("\r\x1B[2K");
      console.log("  " + chalk.hex("#E24B4A")("✗") + "  " + chalk.hex("#888780")("rejected all remaining"));
      return "reject-all";
    }
    // Quit: q / Ctrl+C
    if (ch === "q" || key.name === "ctrl-c") {
      process.stdout.write("\r\x1B[2K");
      if (key.name === "ctrl-c") process.exit(0);
      return "reject-all";
    }
    // Help: ?
    if (ch === "?") {
      process.stdout.write("\r\x1B[2K");
      console.log();
      console.log("  " + chalk.hex("#888780")("Keybindings:"));
      console.log("  " + chalk.hex("#1D9E75")("y  a  ↵  space") + chalk.hex("#5F5E5A")("   accept this file"));
      console.log("  " + chalk.hex("#E24B4A")("n  d") + chalk.hex("#5F5E5A")("               reject this file"));
      if (!opts.isLast) {
        console.log("  " + chalk.hex("#1D9E75")("A") + chalk.hex("#5F5E5A")("                   accept all remaining files"));
        console.log("  " + chalk.hex("#E24B4A")("D") + chalk.hex("#5F5E5A")("                   reject all remaining files"));
      }
      console.log("  " + chalk.hex("#5F5E5A")("q  ctrl-c           quit / reject rest"));
      console.log();
      process.stdout.write("  " + helpLine + "  ");
    }
  }
}

// ─── Auth method selector ─────────────────────────────────────────────────────
// Numbered list with single-keypress selection for provider/method choice.

export async function numberSelect<T>(
  items: Array<{ label: string; hint?: string; value: T }>,
  title?: string
): Promise<T | null> {
  if (title) console.log("  " + chalk.hex("#888780")(title));
  console.log();
  items.forEach((item, i) => {
    console.log(
      "  " + chalk.hex("#5F5E5A")(`${i + 1}`) +
      "  " + chalk.hex("#F1EFE8")(item.label) +
      (item.hint ? "  " + chalk.hex("#5F5E5A")(item.hint) : "")
    );
  });
  console.log();
  process.stdout.write("  " + chalk.hex("#5F5E5A")("Press a number  q  cancel") + "  ");

  while (true) {
    const key = await readKey();
    const n = parseInt(key.name);

    if (!isNaN(n) && n >= 1 && n <= items.length) {
      process.stdout.write("\r\x1B[2K");
      console.log("  " + chalk.hex("#1D9E75")("❯") + "  " + chalk.hex("#F1EFE8")(items[n - 1].label));
      return items[n - 1].value;
    }
    if (key.name === "q" || key.name === "escape" || key.name === "ctrl-c") {
      process.stdout.write("\r\x1B[2K");
      if (key.name === "ctrl-c") process.exit(0);
      return null;
    }
  }
}

// ─── Text input ───────────────────────────────────────────────────────────────
// Full readline-style input with Ctrl+U clear, Ctrl+W word-delete, history.
// Used for free-text prompts (API key entry, prompt text for arena, etc.)

export async function textInput(opts: {
  prompt: string;
  secret?: boolean;
  placeholder?: string;
  validate?: (v: string) => string | null; // return error string or null
}): Promise<string> {
  let value = "";
  const PROMPT = "  " + chalk.hex("#888780")(opts.prompt) + " ";

  const render = () => {
    process.stdout.write("\r\x1B[2K" + PROMPT);
    if (opts.secret) {
      process.stdout.write(chalk.hex("#5F5E5A")("·".repeat(value.length)));
    } else {
      process.stdout.write(chalk.hex("#F1EFE8")(value));
    }
  };

  render();
  const stdin = process.stdin;
  stdin.setRawMode?.(true);
  stdin.resume();
  stdin.setEncoding("utf-8");

  return new Promise((resolve) => {
    const handler = (data: string) => {
      const key = parseKey(data);

      if (key.name === "ctrl-c") {
        stdin.setRawMode?.(false);
        stdin.off("data", handler);
        process.exit(0);
      }

      if (key.name === "enter") {
        stdin.setRawMode?.(false);
        stdin.pause();
        stdin.off("data", handler);

        const err = opts.validate?.(value);
        if (err) {
          process.stdout.write("\r\x1B[2K");
          console.log("  " + chalk.hex("#E24B4A")("✗") + "  " + chalk.hex("#888780")(err));
          render();
          stdin.setRawMode?.(true);
          stdin.resume();
          stdin.on("data", handler);
          return;
        }

        process.stdout.write("\r\x1B[2K" + PROMPT + chalk.hex("#1D9E75")("✓") + "\n");
        resolve(value);
        return;
      }

      if (key.name === "backspace") {
        value = value.slice(0, -1);
      } else if (key.ctrl && key.name === "ctrl-u") {
        value = "";
      } else if (key.ctrl && key.name === "ctrl-w") {
        // Delete last word
        value = value.replace(/\s*\S+\s*$/, "");
      } else if (key.name === "escape") {
        value = "";
      } else if (data.length === 1 && data.charCodeAt(0) >= 32) {
        value += data;
      }

      render();
    };

    stdin.on("data", handler);
  });
}

// ─── Inline key hint renderer ─────────────────────────────────────────────────
// Renders a compact keybinding legend. Used at bottom of interactive views.

export function keyHints(
  bindings: Array<[string, string]>,
  separator = "   "
): string {
  return bindings
    .map(
      ([key, action]) =>
        chalk.hex("#1D9E75")(key) + chalk.hex("#5F5E5A")(" " + action)
    )
    .join(separator);
}

// Re-export parseKey for internal use
export { parseKey };

import chalk from "chalk";

// Minimal task spinner replacing the `ora` dependency (lean loop 3).
// ora cost ~66 ms of require time and ~15 transitive packages, but init's
// tasks are synchronous — the spinner never animates mid-task, so the only
// user-visible behavior is the final ✔/✖ lines. This reproduces ora's
// stream behavior: frames go to stderr, a "- label" line on non-TTY
// streams, and a final colored ✔ (succeed) / ✖ (fail) line.

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export interface TaskSpinner {
  succeed: (text?: string) => void;
  fail: (text?: string) => void;
}

export function taskSpinner(text: string): TaskSpinner {
  const stream = process.stderr;
  const isTty = Boolean(stream.isTTY);
  let timer: NodeJS.Timeout | undefined;
  let frame = 0;
  let finished = false;

  if (isTty) {
    stream.write(`${FRAMES[0]} ${text}`);
    timer = setInterval(() => {
      frame = (frame + 1) % FRAMES.length;
      stream.write(`\r${FRAMES[frame]} ${text}`);
    }, 80);
    timer.unref();
  } else {
    stream.write(`- ${text}\n`);
  }

  const finish = (symbol: string, finalText?: string) => {
    if (finished) return;
    finished = true;
    if (timer) clearInterval(timer);
    if (isTty) stream.write("\r\x1b[K");
    stream.write(`${symbol} ${finalText ?? text}\n`);
  };

  return {
    succeed: (t?: string) => finish(chalk.green("✔"), t),
    fail: (t?: string) => finish(chalk.red("✖"), t),
  };
}

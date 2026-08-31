import { theme } from "./theme";

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/**
 * In-place thinking indicator shown while waiting for the first stream event.
 * Renders on the same line as `prefix` (e.g. "spectre › ") so the prompt
 * stays visible; cleared back to just the prefix when tokens arrive.
 */
export class ThinkingIndicator {
  private timer: NodeJS.Timeout | null = null;
  private frame = 0;
  private active = false;
  private prefix = "";
  private readonly label: string;

  constructor(label = "thinking") {
    this.label = label;
  }

  start(prefix = ""): void {
    if (!process.stdout.isTTY || this.active) return;
    this.active = true;
    this.prefix = prefix;
    this.frame = 0;
    this.render();
    this.timer = setInterval(() => {
      this.frame = (this.frame + 1) % FRAMES.length;
      this.render();
    }, 80);
  }

  /** Clear spinner; leave `prefix` on the line for streamed text to follow. */
  stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (process.stdout.isTTY) {
      process.stdout.write(`\r${this.prefix}\x1b[K`);
    }
  }

  private render(): void {
    const glyph = theme.brandBright(FRAMES[this.frame]!);
    process.stdout.write(
      `\r${this.prefix}${glyph} ${theme.muted(this.label)}…\x1b[K`
    );
  }
}

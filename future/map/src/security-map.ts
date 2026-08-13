import * as fs from "fs";
import * as path from "path";
import chalk from "chalk";
import { Finding } from "../../shared/src/types";

// ─── Types ────────────────────────────────────────────────────────────────────

export type FileRisk = "critical" | "warning" | "clean" | "unscanned";

export interface FileNode {
  name: string;
  fullPath: string;
  relativePath: string;
  risk: FileRisk;
  findings: Finding[];
  isDir: boolean;
  children?: FileNode[];
}

// ─── Security map builder ─────────────────────────────────────────────────────

export class SecurityMap {
  private projectDir: string;
  private findingsByFile: Map<string, Finding[]>;

  private IGNORE = [
    /node_modules/,
    /\.git/,
    /dist\//,
    /build\//,
    /\.next\//,
    /coverage\//,
  ];

  private SCAN_EXTS = new Set([
    ".ts", ".tsx", ".js", ".jsx", ".mjs",
    ".py", ".go", ".rb", ".php",
    ".env", ".json", ".yaml", ".yml",
  ]);

  constructor(projectDir: string, findings: Finding[]) {
    this.projectDir = projectDir;
    this.findingsByFile = new Map();

    for (const f of findings) {
      const existing = this.findingsByFile.get(f.file) ?? [];
      existing.push(f);
      this.findingsByFile.set(f.file, existing);
    }
  }

  // ── Build tree ────────────────────────────────────────────────────────────

  build(): FileNode {
    return this.buildNode(this.projectDir, "");
  }

  private buildNode(fullPath: string, relativePath: string): FileNode {
    const name = path.basename(fullPath) || path.basename(this.projectDir);
    const stat = fs.statSync(fullPath);

    if (!stat.isDirectory()) {
      const findings = this.findingsByFile.get(fullPath) ?? [];
      const ext = path.extname(fullPath);
      const isScanned = this.SCAN_EXTS.has(ext);

      const risk: FileRisk =
        findings.some((f) => f.severity === "critical") ? "critical" :
        findings.some((f) => f.severity === "warning")  ? "warning"  :
        isScanned ? "clean" : "unscanned";

      return { name, fullPath, relativePath, risk, findings, isDir: false };
    }

    // Directory
    const entries = fs.readdirSync(fullPath, { withFileTypes: true });
    const children: FileNode[] = [];

    for (const entry of entries) {
      const childFull = path.join(fullPath, entry.name);
      if (this.IGNORE.some((p) => p.test(childFull))) continue;

      const childRelative = relativePath
        ? `${relativePath}/${entry.name}`
        : entry.name;

      children.push(this.buildNode(childFull, childRelative));
    }

    // Sort: dirs first, then by risk (critical > warning > clean)
    children.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      const riskOrder = { critical: 0, warning: 1, clean: 2, unscanned: 3 };
      return riskOrder[a.risk] - riskOrder[b.risk];
    });

    const risk = children.reduce<FileRisk>((worst, child) => {
      if (child.risk === "critical") return "critical";
      if (child.risk === "warning" && worst !== "critical") return "warning";
      return worst;
    }, "clean");

    return {
      name, fullPath, relativePath, risk,
      findings: [], isDir: true, children,
    };
  }

  // ── Render ────────────────────────────────────────────────────────────────

  render(node?: FileNode, prefix = "", isLast = true): void {
    if (!node) node = this.build();

    if (prefix === "") {
      this.renderLegend();
      console.log(
        "  " + chalk.hex("#F1EFE8").bold(this.projectDir.replace(require("os").homedir(), "~"))
      );
    }

    const connector = isLast ? "╰─ " : "├─ ";
    const extension = isLast ? "   " : "│  ";

    const riskIcon = this.riskIcon(node.risk);
    const nameColor = this.riskColor(node.risk);
    const dimPath = node.isDir ? "/" : "";

    const findingSummary = node.findings.length > 0
      ? chalk.hex("#888780")(
          "  " +
          [
            node.findings.filter((f) => f.severity === "critical").length > 0
              ? chalk.hex("#E24B4A")(`${node.findings.filter((f) => f.severity === "critical").length} crit`)
              : "",
            node.findings.filter((f) => f.severity === "warning").length > 0
              ? chalk.hex("#EF9F27")(`${node.findings.filter((f) => f.severity === "warning").length} warn`)
              : "",
          ]
            .filter(Boolean)
            .join(" ")
        )
      : "";

    console.log(
      "  " +
      chalk.hex("#444441")(prefix + connector) +
      riskIcon + " " +
      nameColor(node.name + dimPath) +
      findingSummary
    );

    if (node.children) {
      const visibleChildren = node.children.slice(0, 40);
      visibleChildren.forEach((child, i) => {
        const childIsLast = i === visibleChildren.length - 1;
        this.render(child, prefix + extension, childIsLast);
      });
      if (node.children.length > 40) {
        console.log(
          "  " +
          chalk.hex("#444441")(prefix + extension + "╰─ ") +
          chalk.hex("#5F5E5A")(`... ${node.children.length - 40} more`)
        );
      }
    }
  }

  renderSummary(node?: FileNode): void {
    if (!node) node = this.build();
    const stats = this.collectStats(node);

    console.log();
    console.log("  " + chalk.hex("#888780")("SECURITY MAP") + "  " + chalk.hex("#5F5E5A")(this.projectDir));
    console.log();

    const total = stats.critical + stats.warning + stats.clean;
    const critBar = "█".repeat(Math.round((stats.critical / Math.max(total, 1)) * 20));
    const warnBar = "█".repeat(Math.round((stats.warning / Math.max(total, 1)) * 20));
    const cleanBar = "█".repeat(Math.max(0, 20 - critBar.length - warnBar.length));

    console.log(
      "  " +
      chalk.hex("#E24B4A")(critBar) +
      chalk.hex("#EF9F27")(warnBar) +
      chalk.hex("#639922")(cleanBar) +
      "  " +
      chalk.hex("#E24B4A")(`${stats.critical} critical`) +
      "  " +
      chalk.hex("#EF9F27")(`${stats.warning} warning`) +
      "  " +
      chalk.hex("#639922")(`${stats.clean} clean`)
    );
    console.log();
  }

  private renderLegend(): void {
    console.log();
    console.log(
      "  " +
      this.riskIcon("critical") + " " + chalk.hex("#E24B4A")("critical") +
      "   " +
      this.riskIcon("warning") + " " + chalk.hex("#EF9F27")("warning") +
      "   " +
      this.riskIcon("clean") + " " + chalk.hex("#639922")("clean") +
      "   " +
      this.riskIcon("unscanned") + " " + chalk.hex("#5F5E5A")("not scanned")
    );
    console.log();
  }

  private riskIcon(risk: FileRisk): string {
    switch (risk) {
      case "critical":  return chalk.hex("#E24B4A")("●");
      case "warning":   return chalk.hex("#EF9F27")("●");
      case "clean":     return chalk.hex("#639922")("●");
      case "unscanned": return chalk.hex("#5F5E5A")("○");
    }
  }

  private riskColor(risk: FileRisk) {
    switch (risk) {
      case "critical":  return chalk.hex("#F09595");
      case "warning":   return chalk.hex("#FAC775");
      case "clean":     return chalk.hex("#F1EFE8");
      case "unscanned": return chalk.hex("#888780");
    }
  }

  private collectStats(node: FileNode): {
    critical: number; warning: number; clean: number;
  } {
    if (!node.isDir) {
      return {
        critical: node.risk === "critical" ? 1 : 0,
        warning: node.risk === "warning" ? 1 : 0,
        clean: node.risk === "clean" ? 1 : 0,
      };
    }
    return (node.children ?? []).reduce(
      (acc, child) => {
        const s = this.collectStats(child);
        return {
          critical: acc.critical + s.critical,
          warning: acc.warning + s.warning,
          clean: acc.clean + s.clean,
        };
      },
      { critical: 0, warning: 0, clean: 0 }
    );
  }
}

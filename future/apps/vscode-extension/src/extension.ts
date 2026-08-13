import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import * as net from "net";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Finding {
  id: string;
  file: string;
  line: number;
  column: number;
  severity: "critical" | "warning" | "info";
  title: string;
  description: string;
  fix: string;
  fixPrompt: string;
  rule: string;
  cwe?: string;
  owasp?: string;
}

interface ScanResult {
  file: string;
  scannedAt: string;
  findings: Finding[];
}

// ─── Extension entry point ────────────────────────────────────────────────────

export function activate(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("Spectre");
  const diagnostics = vscode.languages.createDiagnosticCollection("spectre");
  const provider = new SpectreTreeProvider();

  context.subscriptions.push(diagnostics);

  // Register sidebar tree view
  vscode.window.createTreeView("spectre.findings", {
    treeDataProvider: provider,
    showCollapseAll: true,
  });

  // Register status bar item
  const statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100
  );
  statusBar.command = "spectre.showFindings";
  context.subscriptions.push(statusBar);

  // Watch scan results file for changes
  const watcher = startResultsWatcher(
    diagnostics,
    provider,
    statusBar,
    output
  );
  context.subscriptions.push(watcher);

  // Commands
  context.subscriptions.push(
    vscode.commands.registerCommand("spectre.start", () => startSpectre(output)),
    vscode.commands.registerCommand("spectre.stop", () => stopSpectre(output)),
    vscode.commands.registerCommand("spectre.showFindings", () => {
      vscode.commands.executeCommand("spectre.findings.focus");
    }),
    vscode.commands.registerCommand(
      "spectre.fixFinding",
      (finding: Finding) => fixFinding(finding, output)
    ),
    vscode.commands.registerCommand("spectre.report", () =>
      generateReport(output)
    )
  );

  // Initial status check
  updateStatus(statusBar, []);
  output.appendLine("[Spectre] Extension activated. Run `spectre start` to begin.");
}

export function deactivate() {}

// ─── Results watcher ──────────────────────────────────────────────────────────
// Watches ~/.spectre/session.json to find the active session,
// then watches the scan results file for that session.

function startResultsWatcher(
  diagnostics: vscode.DiagnosticCollection,
  provider: SpectreTreeProvider,
  statusBar: vscode.StatusBarItem,
  output: vscode.OutputChannel
): vscode.Disposable {
  const sessionFile = path.join(
    process.env.HOME ?? process.env.USERPROFILE ?? "",
    ".spectre",
    "session.json"
  );

  let resultsWatcher: fs.FSWatcher | null = null;

  const checkSession = () => {
    if (!fs.existsSync(sessionFile)) {
      updateStatus(statusBar, []);
      return;
    }

    let session: any;
    try {
      session = JSON.parse(fs.readFileSync(sessionFile, "utf-8"));
    } catch {
      return;
    }

    const resultsPath = `/tmp/spectre-sockets/${session.id}-scan.json`;

    if (resultsWatcher) return; // already watching

    if (fs.existsSync(resultsPath)) {
      loadAndApply(resultsPath, diagnostics, provider, statusBar, output);
    }

    resultsWatcher = fs.watch(path.dirname(resultsPath), (_, filename) => {
      if (filename && filename.includes(session.id)) {
        loadAndApply(resultsPath, diagnostics, provider, statusBar, output);
      }
    });
  };

  // Poll session file every 2s
  const interval = setInterval(checkSession, 2000);
  checkSession();

  return {
    dispose: () => {
      clearInterval(interval);
      resultsWatcher?.close();
    },
  };
}

function loadAndApply(
  resultsPath: string,
  diagnostics: vscode.DiagnosticCollection,
  provider: SpectreTreeProvider,
  statusBar: vscode.StatusBarItem,
  output: vscode.OutputChannel
): void {
  if (!fs.existsSync(resultsPath)) return;

  let results: Record<string, ScanResult>;
  try {
    results = JSON.parse(fs.readFileSync(resultsPath, "utf-8"));
  } catch {
    return;
  }

  const allFindings = Object.values(results).flatMap((r) => r.findings);
  applyDiagnostics(results, diagnostics);
  provider.refresh(allFindings);
  updateStatus(statusBar, allFindings);

  const critical = allFindings.filter((f) => f.severity === "critical").length;
  if (critical > 0) {
    output.appendLine(
      `[Spectre] ${critical} critical finding${critical > 1 ? "s" : ""} — see Problems panel`
    );
  }
}

// ─── Diagnostics ─────────────────────────────────────────────────────────────

function applyDiagnostics(
  results: Record<string, ScanResult>,
  collection: vscode.DiagnosticCollection
): void {
  collection.clear();

  for (const [filePath, result] of Object.entries(results)) {
    if (result.findings.length === 0) continue;

    const uri = vscode.Uri.file(filePath);
    const diags: vscode.Diagnostic[] = result.findings.map((f) => {
      const range = new vscode.Range(
        Math.max(0, f.line - 1),
        f.column,
        Math.max(0, f.line - 1),
        f.column + 100
      );

      const severity =
        f.severity === "critical"
          ? vscode.DiagnosticSeverity.Error
          : f.severity === "warning"
          ? vscode.DiagnosticSeverity.Warning
          : vscode.DiagnosticSeverity.Information;

      const diag = new vscode.Diagnostic(
        range,
        `[Spectre] ${f.title}: ${f.description}`,
        severity
      );

      diag.source = "Spectre";
      diag.code = f.cwe ?? f.rule;

      return diag;
    });

    collection.set(uri, diags);
  }
}

// ─── Status bar ───────────────────────────────────────────────────────────────

function updateStatus(
  statusBar: vscode.StatusBarItem,
  findings: Finding[]
): void {
  const critical = findings.filter((f) => f.severity === "critical").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;

  if (critical > 0) {
    statusBar.text = `$(shield) Spectre  $(error) ${critical} critical`;
    statusBar.backgroundColor = new vscode.ThemeColor(
      "statusBarItem.errorBackground"
    );
    statusBar.tooltip = `${critical} critical findings — click to view`;
  } else if (warnings > 0) {
    statusBar.text = `$(shield) Spectre  $(warning) ${warnings}`;
    statusBar.backgroundColor = new vscode.ThemeColor(
      "statusBarItem.warningBackground"
    );
    statusBar.tooltip = `${warnings} warnings — click to view`;
  } else if (findings.length === 0) {
    statusBar.text = `$(shield) Spectre  $(circle-slash) inactive`;
    statusBar.backgroundColor = undefined;
    statusBar.tooltip = "Run `spectre start` to activate";
  } else {
    statusBar.text = `$(shield) Spectre  $(pass) clean`;
    statusBar.backgroundColor = undefined;
    statusBar.tooltip = "No security findings";
  }

  statusBar.show();
}

// ─── Tree data provider ───────────────────────────────────────────────────────

class SpectreTreeProvider
  implements vscode.TreeDataProvider<FindingTreeItem>
{
  private findings: Finding[] = [];
  private _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  refresh(findings: Finding[]): void {
    this.findings = findings;
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(item: FindingTreeItem): vscode.TreeItem {
    return item;
  }

  getChildren(element?: FindingTreeItem): FindingTreeItem[] {
    if (element) return [];

    if (this.findings.length === 0) {
      return [
        new FindingTreeItem(
          "No findings — sandbox may not be active",
          "info",
          null
        ),
      ];
    }

    // Sort: critical first, then warnings, then info
    const sorted = [...this.findings].sort((a, b) => {
      const order = { critical: 0, warning: 1, info: 2 };
      return order[a.severity] - order[b.severity];
    });

    return sorted.map((f) => new FindingTreeItem(f.title, f.severity, f));
  }
}

class FindingTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    severity: "critical" | "warning" | "info",
    public finding: Finding | null
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);

    if (!finding) {
      this.iconPath = new vscode.ThemeIcon("info");
      return;
    }

    this.iconPath = new vscode.ThemeIcon(
      severity === "critical"
        ? "error"
        : severity === "warning"
        ? "warning"
        : "info"
    );

    this.description =
      `${path.basename(finding.file)}:${finding.line}`;

    this.tooltip = new vscode.MarkdownString(
      `**${finding.title}**\n\n${finding.description}\n\n*Fix: ${finding.fix}*`
    );

    this.command = {
      command: "vscode.open",
      title: "Open file",
      arguments: [
        vscode.Uri.file(finding.file),
        {
          selection: new vscode.Range(
            Math.max(0, finding.line - 1),
            0,
            Math.max(0, finding.line - 1),
            0
          ),
        },
      ],
    };

    this.contextValue = "finding";
  }
}

// ─── Commands ─────────────────────────────────────────────────────────────────

async function startSpectre(output: vscode.OutputChannel): Promise<void> {
  const terminal = vscode.window.createTerminal("Spectre");
  terminal.show();
  terminal.sendText("spectre start .");
}

async function stopSpectre(output: vscode.OutputChannel): Promise<void> {
  const terminal = vscode.window.createTerminal("Spectre");
  terminal.show();
  terminal.sendText("spectre stop");
}

async function fixFinding(
  finding: Finding,
  output: vscode.OutputChannel
): Promise<void> {
  vscode.window.showInformationMessage(
    `Spectre: Sending fix request for "${finding.title}"...`
  );
  // The fix prompt gets sent to the agent via the active chat interface
  // In a full implementation this would route through the agent socket
  await vscode.env.clipboard.writeText(finding.fixPrompt);
  vscode.window.showInformationMessage(
    `Fix prompt copied to clipboard — paste it into your AI chat.`
  );
}

async function generateReport(output: vscode.OutputChannel): Promise<void> {
  const workspaceDir = vscode.workspace.workspaceFolders?.[0].uri.fsPath;
  if (!workspaceDir) {
    vscode.window.showErrorMessage("No workspace folder open.");
    return;
  }

  const reportPath = path.join(workspaceDir, "spectre-report.html");
  const terminal = vscode.window.createTerminal("Spectre");
  terminal.sendText(`spectre report --format html --out ${reportPath}`);

  setTimeout(() => {
    if (fs.existsSync(reportPath)) {
      vscode.env.openExternal(vscode.Uri.file(reportPath));
    }
  }, 3000);
}

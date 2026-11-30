import { existsSync, statSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import type { Config } from "../config/schema.js";
import { createLogger } from "../../util/log.js";
import {
  LspClient,
  defaultExtensionsFor,
  formatDiagnostic,
  type Diagnostic,
  type LspServerSpec,
} from "./client.js";

const log = createLogger("lsp");

export interface DiagnosticReport {
  file: string;
  server?: string;
  diagnostics: Diagnostic[];
  error?: string;
}

function specFor(id: string, config: NonNullable<Config["lsp"]>[string]): LspServerSpec | undefined {
  if (config.enabled === false) return undefined;
  if (!config.command.length) return undefined;
  return {
    id,
    command: config.command,
    extensions: (config.extensions ?? defaultExtensionsFor(id)).map((ext) => (ext.startsWith(".") ? ext : `.${ext}`)),
    root: config.root,
    initOptions: config.initOptions,
  };
}

export class LspManager {
  private readonly directory: string;
  private readonly specs: LspServerSpec[];
  private readonly clients = new Map<string, Promise<LspClient | undefined>>();
  private readonly disabled = new Set<string>();

  constructor(config: Config, directory: string) {
    this.directory = resolve(directory);
    this.specs = Object.entries(config.lsp ?? {})
      .map(([id, server]) => specFor(id, server))
      .filter((spec): spec is LspServerSpec => Boolean(spec));
  }

  get enabled(): boolean {
    return this.specs.length > 0;
  }

  get servers(): string[] {
    return this.specs.map((spec) => spec.id);
  }

  handles(filePath: string): boolean {
    return Boolean(this.specForFile(resolve(this.directory, filePath)));
  }

  private specForFile(filePath: string): LspServerSpec | undefined {
    const ext = extname(filePath).toLowerCase();
    return this.specs.find((spec) => spec.extensions.includes(ext));
  }

  private async clientFor(spec: LspServerSpec): Promise<LspClient | undefined> {
    if (this.disabled.has(spec.id)) return undefined;
    let client = this.clients.get(spec.id);
    if (!client) {
      client = LspClient.start(spec, spec.root ?? this.directory).catch((error) => {
        this.disabled.add(spec.id);
        log.warn("cannot start language server", { server: spec.id, error: String(error) });
        return undefined;
      });
      this.clients.set(spec.id, client);
    }
    return client;
  }

  async diagnosticsFor(filePath: string): Promise<DiagnosticReport | undefined> {
    const absolute = resolve(this.directory, filePath);
    if (!existsSync(absolute) || !statSync(absolute).isFile()) return undefined;
    const spec = this.specForFile(absolute);
    if (!spec) return undefined;
    const client = await this.clientFor(spec);
    if (!client) return { file: absolute, server: spec.id, diagnostics: [], error: `Language server "${spec.id}" is unavailable.` };
    try {
      await client.open(absolute);
      const diagnostics = await client.waitForDiagnostics(absolute);
      return { file: absolute, server: spec.id, diagnostics };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { file: absolute, server: spec.id, diagnostics: [], error: message };
    }
  }

  async diagnosticsForMany(paths: string[]): Promise<DiagnosticReport[]> {
    const unique = [...new Set(paths.map((path) => resolve(this.directory, path)))];
    const reports: DiagnosticReport[] = [];
    for (const path of unique) {
      const report = await this.diagnosticsFor(path);
      if (report) reports.push(report);
    }
    return reports;
  }

  formatReport(report: DiagnosticReport): string {
    const rel = relative(this.directory, report.file) || report.file;
    if (report.error) return `${rel}: ${report.error}`;
    if (!report.diagnostics.length) return `${rel}: no diagnostics`;
    return report.diagnostics
      .slice()
      .sort((a, b) => (a.range?.start.line ?? 0) - (b.range?.start.line ?? 0))
      .map((diagnostic) => formatDiagnostic(rel, diagnostic))
      .join("\n");
  }

  errorCount(reports: DiagnosticReport[]): number {
    return reports.reduce(
      (total, report) => total + report.diagnostics.filter((diagnostic) => (diagnostic.severity ?? 1) === 1).length,
      0,
    );
  }

  /** Text block appended to a tool result so the model sees new diagnostics. */
  async checkFiles(paths: string[]): Promise<string | undefined> {
    if (!this.enabled || !paths.length) return undefined;
    const reports = await this.diagnosticsForMany(paths);
    if (!reports.length) return undefined;
    const lines = reports
      .filter((report) => report.diagnostics.length > 0 || report.error)
      .map((report) => this.formatReport(report));
    if (!lines.length) return undefined;
    const errors = this.errorCount(reports);
    const header = errors ? `LSP: ${errors} error${errors === 1 ? "" : "s"} after this change.` : "LSP diagnostics:";
    return [header, ...lines].join("\n");
  }

  async close(): Promise<void> {
    const clients = await Promise.all([...this.clients.values()]);
    await Promise.all(clients.map((client) => client?.close().catch(() => undefined)));
    this.clients.clear();
  }
}

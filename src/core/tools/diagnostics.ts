import { z } from "zod";
import { defineTool, type Tool } from "./types.js";
import { walkFiles } from "./path-utils.js";
import type { LspManager } from "../lsp/manager.js";

export function createDiagnosticsTool(lsp: LspManager): Tool {
  return defineTool({
    name: "diagnostics",
    description:
      "Type-check files with the configured language servers and return errors and warnings. Use after edits, or with paths to check specific files. With no paths, checks the most recently modified source files.",
    schema: z.object({
      paths: z.array(z.string()).optional().describe("Files to check, relative to the project. Omit to check recent files."),
    }),
    async execute(input, context) {
      if (!lsp.enabled) {
        return {
          title: "diagnostics",
          output: "No language servers configured. Add an `lsp` section to codeagent.json, e.g. {\"lsp\":{\"typescript\":{\"command\":[\"typescript-language-server\",\"--stdio\"]}}}.",
        };
      }
      let paths = input.paths?.length ? input.paths : [];
      if (!paths.length) {
        paths = walkFiles(context.directory, { maxFiles: 4000 })
          .map((file) => file.relative)
          .filter((file) => lsp.handles(file))
          .slice(0, 25);
      }
      if (!paths.length) {
        return { title: "diagnostics", output: "No source files matched the configured language servers." };
      }
      const reports = await lsp.diagnosticsForMany(paths);
      if (!reports.length) {
        return { title: "diagnostics", output: "No files checked: paths did not match a configured language server." };
      }
      const body = reports.map((report) => lsp.formatReport(report)).join("\n");
      const errors = lsp.errorCount(reports);
      return {
        title: `diagnostics (${errors} error${errors === 1 ? "" : "s"})`,
        output: body,
        isError: false,
        metadata: { errors },
      };
    },
  });
}

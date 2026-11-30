import type { Session, SessionMessage } from "./model.js";
import { BRAND, VERSION } from "../../brand.js";

function fence(content: string): string {
  const ticks = content.includes("````") ? "`````" : "````";
  return `${ticks}\n${content}\n${ticks}`;
}

export function sessionToMarkdown(session: Session, messages: SessionMessage[]): string {
  const lines: string[] = [];
  lines.push(`# ${BRAND.name} session: ${session.title}`);
  lines.push("");
  lines.push(`- Session: \`${session.id}\``);
  lines.push(`- Directory: \`${session.directory}\``);
  if (session.model) lines.push(`- Model: \`${session.model}\``);
  if (session.agent) lines.push(`- Agent: \`${session.agent}\``);
  if (session.parentId) lines.push(`- Parent session: \`${session.parentId}\``);
  lines.push(`- Started: ${new Date(session.createdAt).toISOString()}`);
  lines.push(`- Exported: ${new Date().toISOString()} by ${BRAND.name} v${VERSION}`);
  lines.push("");

  for (const message of messages) {
    lines.push(message.role === "user" ? "## User" : `## ${BRAND.name}`);
    lines.push("");
    for (const part of message.parts) {
      if (part.type === "text") {
        lines.push(part.text.trim());
        lines.push("");
      } else if (part.type === "reasoning") {
        lines.push("<details><summary>Reasoning</summary>");
        lines.push("");
        lines.push(part.text.trim());
        lines.push("");
        lines.push("</details>");
        lines.push("");
      } else if (part.type === "file") {
        lines.push(`File: \`${part.path}\``);
        if (part.content) lines.push("", fence(part.content), "");
        if (part.error) lines.push(`File error: ${part.error}`);
      } else if (part.type === "tool") {
        lines.push(`### Tool: ${part.name} (${part.status})`);
        lines.push("");
        lines.push(fence(JSON.stringify(part.input ?? {}, null, 2)));
        lines.push("");
        if (part.output) {
          lines.push(fence(part.output));
          lines.push("");
        }
      }
    }
    if (message.error) {
      lines.push(`> Error: ${message.error}`);
      lines.push("");
    }
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function sessionToJson(session: Session, messages: SessionMessage[]): string {
  return JSON.stringify(
    {
      brand: BRAND.name,
      version: VERSION,
      exportedAt: new Date().toISOString(),
      session,
      messages,
    },
    null,
    2,
  );
}

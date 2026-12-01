import { bool, flag, rejectUnknown, type Args } from "../args.js";
import { printError, ui } from "../format.js";
import { resolveDirectory } from "../util.js";
import { startServer } from "../../server/api.js";
import { CodeAgentError } from "../../util/errors.js";

export async function serveCommand(args: Args): Promise<number> {
  rejectUnknown(args);
  const directory = resolveDirectory(flag(args, "directory"));
  const portFlag = flag(args, "port");
  const port = portFlag !== undefined ? Number(portFlag) : 4096;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CodeAgentError("USAGE", `Invalid port: ${portFlag}`);
  }
  const host = flag(args, "host") ?? "127.0.0.1";
  const token = flag(args, "token") ?? process.env.CODEAGENT_SERVER_TOKEN ?? process.env.CODEAGENT_SERVER_TOKEN or FERRO_SERVER_TOKEN;
  try {
    const server = await startServer({ directory, host, port, token, autoApprove: bool(args, "yes") });
    process.stdout.write(`${ui.bold("CodeAgent API")} listening on ${ui.accent(server.url)}\n`);
    process.stdout.write(`${ui.muted(`${directory} · auth ${token ? "bearer token required" : "none (local only)"} · auto-approve ${bool(args, "yes") ? "on" : "off"}`)}\n`);
    process.stdout.write(
      `${ui.muted("POST /run {\"prompt\":\"...\"} · GET /sessions · GET /sessions/:id · GET /models · GET /health")}\n`,
    );
    if (host === "0.0.0.0" && !token) {
      process.stdout.write(`${ui.muted("warning: listening on all interfaces without a token; set --token or CODEAGENT_SERVER_TOKEN or FERRO_SERVER_TOKEN.")}\n`);
    }
    const shutdown = async () => {
      await server.close().catch(() => undefined);
      process.exit(0);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    await new Promise<void>(() => {
      // Stay alive until a signal arrives.
    });
    return 0;
  } catch (error) {
    printError(error);
    return 1;
  }
}

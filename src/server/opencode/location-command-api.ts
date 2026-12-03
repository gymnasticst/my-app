import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { loadCommands } from "../../core/commands/loader.js";

export interface OpenCodeLocationCommandApiOptions {
  method: string;
  url: URL;
  directory: string;
}

function projectId(directory: string): string {
  return "prj_" + createHash("sha1").update(resolve(directory)).digest("hex").slice(0, 16);
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/** OpenCode location and slash-command discovery routes. */
export function handleOpenCodeLocationCommandApi(options: OpenCodeLocationCommandApiOptions): Response | undefined {
  if (options.method !== "GET") return undefined;
  const path = options.url.pathname.replace(/\/+$/, "") || "/";
  const directory = options.url.searchParams.get("location[directory]") ?? options.directory;
  if (resolve(directory) !== resolve(options.directory)) {
    return json({ name: "LocationNotFoundError", message: "Location is not available on this server" }, 404);
  }
  if (path === "/api/location") {
    return json({
      directory: options.directory,
      project: { id: projectId(options.directory), directory: options.directory, canonical: options.directory },
    });
  }
  if (path === "/api/command") {
    return json({
      location: { directory: options.directory },
      data: loadCommands(options.directory).map((command) => ({
        name: command.name,
        ...(command.description ? { description: command.description } : {}),
      })),
    });
  }
  return undefined;
}

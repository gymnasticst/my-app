import { bool, flag, rejectUnknown, type Args } from "../args.js";
import { ui, table } from "../format.js";
import { resolveDirectory } from "../util.js";
import { loadCommands, loadSkills } from "../../core/commands/loader.js";
import { CodeAgentError } from "../../util/errors.js";

export async function commandsCommand(args: Args): Promise<number> {
  rejectUnknown(args);
  const directory = resolveDirectory(flag(args, "directory"));
  const [sub = "list", name] = args.positionals;
  const commands = loadCommands(directory);
  const skills = loadSkills(directory);

  if (sub === "show") {
    if (!name) throw new CodeAgentError("USAGE", "Usage: ferro commands show <name>");
    const command = commands.find((entry) => entry.name === name);
    if (!command) {
      const available = commands.map((entry) => entry.name).join(", ") || "none";
      throw new CodeAgentError("USAGE", `Unknown command "${name}". Available commands: ${available}.`);
    }
    process.stdout.write(`${ui.bold(`/${command.name}`)}${command.description ? ` — ${command.description}` : ""}\n`);
    process.stdout.write(`${ui.muted(command.source)}\n\n${command.template}\n`);
    return 0;
  }

  if (sub !== "list") {
    throw new CodeAgentError("USAGE", `Unknown commands subcommand: ${sub}`, { hint: "ferro commands [list|show <name>]" });
  }

  if (bool(args, "json")) {
    process.stdout.write(
      `${JSON.stringify({ commands: commands.map(({ template, ...rest }) => rest), skills }, null, 2)}\n`,
    );
    return 0;
  }

  if (!commands.length) {
    process.stdout.write(`${ui.muted("No commands. Add .ferro/commands/<name>.md with optional frontmatter.")}\n`);
  } else {
    process.stdout.write(
      `${table(
        ["command", "source", "description"],
        commands.map((command) => [`/${command.name}`, command.scope, command.description ?? ""]),
      )}\n`,
    );
  }

  if (skills.length) {
    process.stdout.write(`\n${ui.bold("Skills")}\n`);
    process.stdout.write(
      `${table(
        ["skill", "source", "description"],
        skills.map((skill) => [skill.name, skill.scope, skill.description]),
      )}\n`,
    );
  }
  return 0;
}

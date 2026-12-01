import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { findCommand, loadCommands, loadSkills, projectCommandsDir, projectSkillsDir, renderCommand, skillsPrompt } from "../src/core/commands/loader.js";
import { agentFilesFor, loadInstructions } from "../src/core/context/instructions.js";
import { loadAgents } from "../src/core/agent/agents.js";
import { ConfigSchema } from "../src/core/config/schema.js";
import { tempProject } from "./helpers.js";

test("commands: loads project and global markdown, frontmatter and argument substitution", (t) => {
  const project = tempProject({
    ".ferro/commands/review.md": "---\ndescription: Review a diff\nagent: reviewer\nmodel: mock/fast\n---\nReview changes: $ARGUMENTS\nFocus file: $1",
    ".ferro/commands/plain.md": "Write a short note about the change.",
    ".ferro/commands/disabled.md": "---\nenabled: false\n---\nNever show me.",
  });
  const global = tempProject({ "commands/ship.md": "---\ndescription: Ship it\n---\nShip the release." });
  t.after(() => {
    project.cleanup();
    global.cleanup();
  });

  const commands = loadCommands(project.directory, { globalDir: join(global.directory, "commands") });
  assert.deepEqual(commands.map((command) => command.name), ["plain", "review", "ship"]);
  const review = findCommand(commands, "review");
  assert.ok(review);
  assert.equal(review.description, "Review a diff");
  assert.equal(review.agent, "reviewer");
  assert.equal(review.model, "mock/fast");
  assert.equal(review.scope, "project");
  assert.equal(findCommand(commands, "ship")?.scope, "global");
  assert.equal(
    renderCommand(review, "src/a.ts polish the error copy"),
    "Review changes: src/a.ts polish the error copy\nFocus file: src/a.ts",
  );

  const plain = findCommand(commands, "plain");
  assert.ok(plain);
  assert.equal(renderCommand(plain, "auth flow"), "Write a short note about the change.\n\nauth flow");
});

test("skills: loads SKILL.md directories and builds a system-prompt catalogue", (t) => {
  const project = tempProject({
    ".ferro/skills/deploy/SKILL.md": "---\nname: deploy\ndescription: How to deploy Ferro\n---\n# Deploy\n\nRun the release script.",
    ".ferro/skills/notes.md": "Take structured notes while you work.",
  });
  t.after(() => project.cleanup());

  const skills = loadSkills(project.directory, { globalDir: join(project.home, "missing") });
  assert.deepEqual(skills.map((skill) => skill.name), ["deploy", "notes"]);
  const deploy = skills.find((skill) => skill.name === "deploy");
  assert.ok(deploy);
  assert.equal(deploy.description, "How to deploy Ferro");
  assert.match(deploy.body, /Run the release script/);
  assert.equal(skills.find((skill) => skill.name === "notes")?.description, "Take structured notes while you work.");

  const prompt = skillsPrompt(skills);
  assert.match(prompt, /## Skills/);
  assert.match(prompt, /- deploy: How to deploy Ferro/);
  assert.match(prompt, /`skill` tool/);
});


test("commands and skills: CodeAgent .ca paths are canonical and override legacy .ferro files", (t) => {
  const project = tempProject({
    ".ferro/commands/review.md": "Legacy review command.",
    ".ca/commands/review.md": "Canonical review command.",
    ".ferro/commands/legacy-only.md": "Legacy command remains available.",
    ".ferro/skills/release/SKILL.md": "---\nname: release\ndescription: Legacy release skill\n---\nLegacy body.",
    ".ca/skills/release/SKILL.md": "---\nname: release\ndescription: Canonical release skill\n---\nCanonical body.",
  });
  t.after(() => project.cleanup());

  assert.equal(projectCommandsDir(project.directory), join(project.directory, ".ca", "commands"));
  assert.equal(projectSkillsDir(project.directory), join(project.directory, ".ca", "skills"));

  const commands = loadCommands(project.directory, { globalDir: join(project.home, "missing") });
  assert.deepEqual(commands.map((command) => command.name), ["legacy-only", "review"]);
  assert.equal(findCommand(commands, "review")?.template, "Canonical review command.");
  assert.equal(findCommand(commands, "legacy-only")?.template, "Legacy command remains available.");

  const skills = loadSkills(project.directory, { globalDir: join(project.home, "missing") });
  assert.deepEqual(skills.map((skill) => skill.name), ["release"]);
  assert.equal(skills[0]?.description, "Canonical release skill");
  assert.equal(skills[0]?.body, "Canonical body.");
});


test("project context and agents: .ca files are canonical and .ferro remains a fallback", (t) => {
  const project = tempProject({
    ".ferro/AGENTS.md": "Legacy project instructions.",
    ".ca/AGENTS.md": "Canonical project instructions.",
    ".ferro/agents/reviewer.md": "---\\ndescription: Legacy reviewer\\n---\\nLegacy reviewer prompt.",
    ".ca/agents/reviewer.md": "---\\ndescription: Canonical reviewer\\n---\\nCanonical reviewer prompt.",
  });
  t.after(() => project.cleanup());

  const config = ConfigSchema.parse({});
  const instructionFiles = loadInstructions(config, project.directory)
    .filter((file) => file.path.startsWith(project.directory));
  assert.deepEqual(
    instructionFiles.map((file) => file.content.trim()),
    ["Legacy project instructions.", "Canonical project instructions."],
  );

  const projectAgentFiles = agentFilesFor(project.directory).filter((path) => path.startsWith(project.directory));
  assert.ok(projectAgentFiles.some((path) => path.includes("/.ferro/agents/")));
  assert.ok(projectAgentFiles.some((path) => path.includes("/.ca/agents/")));

  const agents = loadAgents(config, project.directory);
  assert.equal(agents.get("reviewer")?.description, "Canonical reviewer");
  assert.equal(agents.get("reviewer")?.prompt, "Canonical reviewer prompt.");
});

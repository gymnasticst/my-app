#!/usr/bin/env node
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "@babel/core";
import solid from "babel-preset-solid";
import typescript from "@babel/preset-typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const includeTests = process.argv.includes("--include-tests");

async function listFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function compileTree(sourceRoot, outputRoot) {
  for (const sourcePath of await listFiles(sourceRoot)) {
    const relativePath = relative(sourceRoot, sourcePath);
    if (relativePath.endsWith(".d.ts")) continue;

    const extension = extname(sourcePath);
    const isTypeScript = extension === ".ts" || extension === ".tsx";
    const isTsx = extension === ".tsx";
    const outputRelative = isTypeScript
      ? relativePath.slice(0, -extension.length) + ".js"
      : relativePath;
    const outputPath = join(outputRoot, outputRelative);
    await mkdir(dirname(outputPath), { recursive: true });

    if (!isTypeScript) {
      await copyFile(sourcePath, outputPath);
      continue;
    }

    const source = await readFile(sourcePath, "utf8");
    const presets = [];
    if (isTsx) {
      presets.push([solid, { moduleName: "@opentui/solid", generate: "universal" }]);
    }
    presets.push([typescript, { allExtensions: true, isTSX: isTsx, onlyRemoveTypeImports: true }]);

    const transformed = transformSync(source, {
      filename: sourcePath,
      configFile: false,
      babelrc: false,
      sourceMaps: false,
      comments: true,
      presets,
    });
    if (!transformed?.code) throw new Error(`Solid transform produced no output for ${relativePath}`);
    await writeFile(outputPath, transformed.code + "\n");
  }
}

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await compileTree(join(root, "src"), dist);
await compileTree(join(root, "packages/schema/src"), join(dist, "packages/schema/src"));
await copyFile(join(root, "packages/schema/package.json"), join(dist, "packages/schema/package.json"));
await compileTree(join(root, "packages/core/src"), join(dist, "packages/core/src"));
await copyFile(join(root, "packages/core/package.json"), join(dist, "packages/core/package.json"));
const corePackagePath = join(dist, "packages/core/package.json");
const corePackageMetadata = JSON.parse(await readFile(corePackagePath, "utf8"));
corePackageMetadata.imports = { ...corePackageMetadata.imports };
await writeFile(corePackagePath, JSON.stringify(corePackageMetadata, null, 2) + "\n");
// Source imports cross from packages/core into src/. In the compiled layout,
// both trees live directly under dist/, so rewrite only this package-boundary path.
const coreConfigRuntimePath = join(dist, "packages/core/src/config-runtime.js");
const coreConfigRuntime = await readFile(coreConfigRuntimePath, "utf8");
await writeFile(
  coreConfigRuntimePath,
  coreConfigRuntime.replaceAll("../../../src/", "../../../"),
);
// The dist package is its own Node package scope. Resolve source aliases to the
// compiled package mirrors for both the published CLI and the test runner.
const packageMetadata = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
packageMetadata.imports = {
  ...packageMetadata.imports,
  "#codeagent-core/*": "./packages/core/src/*.js",
  "#codeagent-schema/*": "./packages/schema/src/*.js",
  "#codeagent-app/*": "./*.js",
};
await writeFile(join(dist, "package.json"), JSON.stringify(packageMetadata, null, 2) + "\n");

if (includeTests) {
  const compiledSource = await listFiles(dist);
  const testSourceMirror = join(dist, "src");
  for (const sourcePath of compiledSource) {
    const relativePath = relative(dist, sourcePath);
    // dist/package.json already supplies the ESM scope and import aliases.
    // Mirroring it here would resolve those aliases one directory too deep.
    if (relativePath === "package.json") continue;
    const destination = join(testSourceMirror, relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(sourcePath, destination);
  }
  await compileTree(join(root, "test"), join(dist, "test"));
}

process.stdout.write(includeTests
  ? "Solid source and tests compiled to dist/\n"
  : "Solid source compiled to dist/\n");

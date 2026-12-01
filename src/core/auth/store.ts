import { chmodSync, existsSync, statSync } from "node:fs";
import { appPaths, ensureDir } from "../../util/paths.js";
import { writeFileAtomic, readFileIfExists } from "../../util/atomic.js";
import { CodeAgentError } from "../../util/errors.js";
import { maskSecret } from "../../util/text.js";
import { createLogger } from "../../util/log.js";
import type { ProviderConfig } from "../config/schema.js";

const log = createLogger("auth", { secrets: false });

export interface Credential {
  type: "api";
  key: string;
  addedAt: number;
}

interface AuthFile {
  version: 1;
  credentials: Record<string, Credential>;
}

const EMPTY: AuthFile = { version: 1, credentials: {} };

export function envKeyName(provider: string): string {
  return `CODEAGENT_API_KEY_${provider.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export function legacyEnvKeyName(provider: string): string {
  return `FERRO_API_KEY_${provider.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

function readAuth(): AuthFile {
  const path = appPaths().authPath;
  const raw = readFileIfExists(path);
  if (!raw) return { ...EMPTY, credentials: {} };
  try {
    const parsed = JSON.parse(raw) as Partial<AuthFile>;
    if (!parsed || typeof parsed !== "object" || !parsed.credentials) {
      throw new Error("credentials object missing");
    }
    return { version: 1, credentials: parsed.credentials };
  } catch (error) {
    throw new CodeAgentError("AUTH", `Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`, {
      hint: "Remove the file and run `ferro auth login <provider>` again.",
    });
  }
}

function writeAuth(auth: AuthFile): void {
  const paths = appPaths();
  ensureDir(paths.dataDir);
  writeFileAtomic(paths.authPath, `${JSON.stringify(auth, null, 2)}\n`, 0o600);
}

export function saveCredential(provider: string, key: string): void {
  if (!key.trim()) throw new CodeAgentError("USAGE", "API key is empty");
  const auth = readAuth();
  auth.credentials[provider] = { type: "api", key: key.trim(), addedAt: Date.now() };
  writeAuth(auth);
  log.info("credential saved", { provider });
}

export function removeCredential(provider: string): boolean {
  const auth = readAuth();
  if (!auth.credentials[provider]) return false;
  delete auth.credentials[provider];
  writeAuth(auth);
  log.info("credential removed", { provider });
  return true;
}

export function listCredentials(): { provider: string; masked: string; addedAt: number }[] {
  const auth = readAuth();
  return Object.entries(auth.credentials)
    .map(([provider, credential]) => ({ provider, masked: maskSecret(credential.key), addedAt: credential.addedAt }))
    .sort((a, b) => a.provider.localeCompare(b.provider));
}

export function getStoredCredential(provider: string): string | undefined {
  return readAuth().credentials[provider]?.key;
}

export interface ResolveKeyOptions {
  provider: string;
  providerConfig?: ProviderConfig;
  builtinEnv?: string[];
}

export function resolveApiKey(options: ResolveKeyOptions): string | undefined {
  const candidates = [envKeyName(options.provider), legacyEnvKeyName(options.provider), ...(options.builtinEnv ?? []), ...(options.providerConfig?.env ?? [])];
  for (const name of candidates) {
    const value = process.env[name];
    if (value && value.trim()) return value.trim();
  }
  const literal = options.providerConfig?.options?.apiKey?.trim();
  if (literal) return literal;
  return getStoredCredential(options.provider);
}

export function credentialSource(options: ResolveKeyOptions): string | undefined {
  for (const name of [envKeyName(options.provider), legacyEnvKeyName(options.provider), ...(options.builtinEnv ?? []), ...(options.providerConfig?.env ?? [])]) {
    if (process.env[name]) return `env:${name}`;
  }
  if (options.providerConfig?.options?.apiKey) return "config";
  if (getStoredCredential(options.provider)) return "auth.json";
  return undefined;
}

export function hasCredential(provider: string, providerConfig?: ProviderConfig, builtinEnv?: string[]): boolean {
  return Boolean(resolveApiKey({ provider, providerConfig, builtinEnv }));
}

export function authFilePath(): string {
  return appPaths().authPath;
}

export function checkAuthFilePermissions(): string[] {
  const warnings: string[] = [];
  const path = appPaths().authPath;
  if (!existsSync(path)) return warnings;
  if (process.platform === "win32") return warnings;
  const mode = statSync(path).mode & 0o777;
  if (mode & 0o077) {
    warnings.push(`auth.json is readable by other users (mode ${mode.toString(8)}); fixing to 600`);
    try {
      chmodSync(path, 0o600);
    } catch {
      // best effort
    }
  }
  return warnings;
}

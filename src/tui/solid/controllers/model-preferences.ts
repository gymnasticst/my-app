import { readSettings, writeSettings } from "../../../core/config/loader.js";

const MAX_RECENT_MODELS = 12;

export interface ModelPreferences {
  favorites: string[];
  recent: string[];
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.trim().length > 0))];
}

/** Reads the user's model favorites and recents from the private TUI settings file. */
export function readModelPreferences(): ModelPreferences {
  const settings = readSettings();
  return {
    favorites: strings(settings.modelFavorites),
    recent: strings(settings.modelRecent),
  };
}

/** Toggle a provider/model reference without changing the active model or provider config. */
export function toggleFavoriteModel(modelRef: string): ModelPreferences {
  const value = modelRef.trim();
  if (!value) throw new Error("Model reference cannot be empty.");
  const settings = readSettings();
  const favorites = strings(settings.modelFavorites);
  const next = favorites.includes(value)
    ? favorites.filter((item) => item !== value)
    : [...favorites, value];
  writeSettings({ ...settings, modelFavorites: next });
  return { favorites: next, recent: strings(settings.modelRecent) };
}

/** Record the newest selected model first and keep a bounded, de-duplicated history. */
export function rememberRecentModel(modelRef: string): ModelPreferences {
  const value = modelRef.trim();
  if (!value) return readModelPreferences();
  const settings = readSettings();
  const recent = [value, ...strings(settings.modelRecent).filter((item) => item !== value)]
    .slice(0, MAX_RECENT_MODELS);
  writeSettings({ ...settings, modelRecent: recent });
  return { favorites: strings(settings.modelFavorites), recent };
}

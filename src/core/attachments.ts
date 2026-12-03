import { existsSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { ImagePart } from "./session/model.js";
import { CodeAgentError } from "../util/errors.js";

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

export function isImagePath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return IMAGE_EXTENSIONS.has(lower.slice(lower.lastIndexOf(".")));
}

export function detectImageMediaType(buffer: Buffer): string | undefined {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 6 && buffer.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return undefined;
}

export function loadImage(filePath: string, directory: string): ImagePart {
  const absolute = resolve(directory, filePath);
  if (!existsSync(absolute) || !statSync(absolute).isFile()) {
    throw new CodeAgentError("USAGE", `Image not found: ${filePath}`);
  }
  const bytes = statSync(absolute).size;
  if (bytes > MAX_IMAGE_BYTES) {
    throw new CodeAgentError("USAGE", `Image is too large (${Math.round(bytes / 1024 / 1024)} MB): ${filePath}`, {
      hint: "The limit is 20 MB per image.",
    });
  }
  const buffer = readFileSync(absolute);
  const mediaType = detectImageMediaType(buffer);
  if (!mediaType) {
    throw new CodeAgentError("USAGE", `Unsupported image format: ${filePath}`, {
      hint: "Supported formats: PNG, JPEG, GIF, WebP.",
    });
  }
  return {
    type: "image",
    mediaType,
    data: buffer.toString("base64"),
    path: relative(directory, absolute).replace(/\\/g, "/"),
    bytes,
  };
}

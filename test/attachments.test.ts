import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { detectImageMediaType, isImagePath, loadImage } from "../src/core/attachments.js";
import { tempProject } from "./helpers.js";

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

test("attachments: detects image formats and loads a base64 part", (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const png = join(project.directory, "shot.png");
  writeFileSync(png, Buffer.concat([PNG_HEADER, Buffer.alloc(64, 1)]));
  const jpeg = join(project.directory, "photo.jpg");
  writeFileSync(jpeg, Buffer.concat([JPEG_HEADER, Buffer.alloc(32, 2)]));

  assert.equal(isImagePath("shot.png"), true);
  assert.equal(isImagePath("notes.md"), false);
  assert.equal(detectImageMediaType(PNG_HEADER), "image/png");
  assert.equal(detectImageMediaType(JPEG_HEADER), "image/jpeg");
  assert.equal(detectImageMediaType(Buffer.from("not an image")), undefined);

  const part = loadImage("shot.png", project.directory);
  assert.equal(part.type, "image");
  assert.equal(part.mediaType, "image/png");
  assert.equal(part.path, "shot.png");
  assert.ok(part.bytes && part.bytes > 0);
  assert.equal(Buffer.from(part.data, "base64").subarray(0, 8).toString("hex"), PNG_HEADER.subarray(0, 8).toString("hex"));
});

test("attachments: rejects missing files and non-image content", (t) => {
  const project = tempProject({ "notes.txt": "hello" });
  t.after(() => project.cleanup());
  assert.throws(() => loadImage("missing.png", project.directory), /Image not found/);
  assert.throws(() => loadImage("notes.txt", project.directory), /Unsupported image format/);
});

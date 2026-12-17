// Run against a locally running Folio server with bun verify-export.ts.
import sharp from "sharp";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const root = await mkdtemp(join(tmpdir(), "folio-verify-"));
const base = "http://127.0.0.1:" + (process.env.PORT || 3210);
async function post(path: string, body: BodyInit = "{}") {
  const response = await fetch(base + "/" + path, {
    method: "POST",
    headers: { "X-Folio": "1" },
    body,
  });
  if (!response.ok) throw Error(await response.text());
  return response.json();
}
try {
  const { s } = await post("open", JSON.stringify({ path: root }));
  const key = await post("begin?s=" + s);
  for (const background of ["red", "green", "blue"]) {
    const png = await sharp({
      create: { width: 2475, height: 2475, background, channels: 3 },
    })
      .png()
      .toBuffer();
    await post("render?s=" + s + "&key=" + key, png);
  }
  const zip = await fetch(base + "/zip?s=" + s + "&key=" + key, {
    signal: AbortSignal.timeout(10000),
  });
  assert(zip.ok);
  const file = join(root, "book.zip");
  await Bun.write(file, await zip.arrayBuffer());
  const names = await Bun.$`unzip -Z1 ${file}`.text();
  assert.equal(names.trim(), "001.jpg\n002.jpg\n003.jpg");
  for (const name of names.trim().split("\n")) {
    const jpg = await Bun.$`unzip -p ${file} ${name}`.arrayBuffer();
    const meta = await sharp(Buffer.from(jpg)).metadata();
    assert.equal(meta.density, 300);
    assert.equal(meta.width, 2475);
    assert.equal(meta.height, 2475);
  }
  console.log("Verified three ordered JPEGs at 2475 × 2475 and 300 DPI.");
} finally {
  await rm(root, { recursive: true, force: true });
}

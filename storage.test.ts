import { test, expect } from "bun:test";
import sharp from "sharp";
import { mkdtemp, rm, writeFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Project, hash } from "./storage";
import { empty, validate } from "./model";
test("600 photos, EXIF orientation, sidecars, revision checks, snapshot rotation and original preservation", async () => {
  const root = await mkdtemp(join(tmpdir(), "folio-fixture-"));
  try {
    const project = new Project(await realpath(root));
    await project.init();
    const jpeg = await sharp({
      create: { width: 30, height: 20, channels: 3, background: "blue" },
    })
      .jpeg()
      .toBuffer();
    for (let i = 0; i < 599; i++) await writeFile(join(root, i + ".jpg"), jpeg);
    await sharp(jpeg)
      .withMetadata({ orientation: 6 })
      .withExif({ IFD2: { DateTimeOriginal: "2001:01:01 12:00:00" } })
      .toFile(join(root, "rotated.jpg"));
    await writeFile(
      join(root, "25.jpg.json"),
      JSON.stringify({ photoTakenTime: { timestamp: "100" } }),
    );
    await writeFile(join(root, "unsupported.heic"), "fixture");
    const b = empty();
    expect(await project.scan(b)).toBe(600);
    validate(b);
    expect(project.skipped).toContain("unsupported.heic");
    expect(b.photos[b.pages[0].ids[0]].path).toBe("25.jpg");
    expect(b.photos[b.pages[1].ids[0]].source).toBe("EXIF");
    expect(b.photos[b.pages[1].ids[0]].w).toBe(20);
    const rev = await project.save(b, hash(""));
    expect(hash(await project.read())).toBe(rev);
    await expect(project.save(b, hash(""))).rejects.toThrow("changed on disk");
    for (let i = 0; i < 23; i++) {
      b.pages[0].name = String(i);
      await project.snapshot(JSON.stringify(b), 1700000000000 + i * 300001);
    }
    expect(await project.snapshots()).toHaveLength(20);
    expect(await Bun.file(join(root, "25.jpg")).arrayBuffer()).toEqual(
      jpeg.buffer.slice(jpeg.byteOffset, jpeg.byteOffset + jpeg.byteLength),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

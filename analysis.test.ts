import { test, expect } from "bun:test";
import sharp from "sharp";
import { appendFile, mkdtemp, realpath, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Analysis } from "./analysis";
import { empty } from "./model";
import { Project, hash } from "./storage";
test("results survive a cut-off write, follow file changes and forget faces", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "folio-analysis-")));
  try {
    for (const name of ["a", "b"])
      await sharp({
        create: { width: 30, height: 20, channels: 3, background: "blue" },
      })
        .jpeg()
        .toFile(join(root, name + ".jpg"));
    const project = new Project(root),
      book = empty();
    await project.init();
    await project.scan(book);
    const mtime = new Date(1700000000000);
    await utimes(join(root, "a.jpg"), mtime, mtime);
    const key = hash("a.jpg:" + mtime.getTime());
    const line = (version: string, extra: object) =>
      "\n" + JSON.stringify({ key, version, ...extra });
    const folder = join(project.base, "analysis");
    await new Analysis(project).load();
    const vector = Buffer.from(new Float32Array([1, 0]).buffer).toString(
      "base64",
    );
    const face = { box: [0, 0, 1, 1], px: 99, score: 0.9, vector };
    await appendFile(
      join(folder, "vision.jsonl"),
      line("vision-2", {
        print: vector,
        quality: { focus: 0.05, mean: 100, dark: 0, bright: 0 },
      }),
    );
    await appendFile(join(folder, "vision.jsonl"), '\n{"key":"cut o');
    await appendFile(
      join(folder, "faces.jsonl"),
      line("old", { faces: [face] }),
    );
    let analysis = await new Analysis(project).load();
    let status = await analysis.status(project, book);
    expect(status.total).toBe(2);
    expect(status.done).toEqual({ vision: 1, faces: 0, grades: 0, labels: 0 });

    await appendFile(
      join(folder, "faces.jsonl"),
      line("buffalo_l-1", { faces: [face] }),
    );
    analysis = await new Analysis(project).load();
    await analysis.person("Ann", [key + "-0"], []);
    await analysis.dismiss(["x"]);
    analysis = await new Analysis(project).load();
    const result = await analysis.suggest(project, book);
    expect(result.people.map((p) => p.name)).toEqual(["Ann"]);
    expect(result.dismissed).toBe(1);
    expect(result.pool).toHaveLength(2);
    expect(analysis.face(key + "-0").path).toBe(join(root, "a.jpg"));
    expect(() => analysis.face("../../x-0")).toThrow("Unknown face");

    let graded = await analysis.graded(project, book);
    const [flagged] = Object.keys(graded.photos);
    expect(graded).toEqual({
      photos: { [flagged]: { problems: ["Blurry"] } },
      kept: [],
    });
    await analysis.keep([flagged, flagged]);
    analysis = await new Analysis(project).load();
    graded = await analysis.graded(project, book);
    expect(graded.kept).toEqual([flagged]);
    await analysis.unkeep();
    expect((await analysis.graded(project, book)).kept).toEqual([]);

    // Merging keeps the first saved person, and faces removed from either stay out.
    await analysis.person("", ["x-0"], []);
    const [ann, other] = analysis.review.people;
    await analysis.exclude({ ...other, faces: ["x-0", "y-0"] }, "y-0");
    await analysis.person(
      "Ann",
      [...ann.faces, "x-0", "z-0"],
      [ann.id, other.id, "auto:z-0"],
    );
    expect(analysis.review.people).toEqual([
      { id: ann.id, name: "Ann", faces: [key + "-0", "x-0", "z-0"] },
    ]);
    expect(analysis.review.not["y-0"]).toEqual([ann.id]);

    await analysis.forgetFaces();
    analysis = await new Analysis(project).load();
    expect((await analysis.suggest(project, book)).people).toEqual([]);
    expect(analysis.review.dismissed).toHaveLength(1);

    await utimes(join(root, "a.jpg"), new Date(), new Date());
    status = await analysis.status(project, book);
    expect(status.done.vision).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

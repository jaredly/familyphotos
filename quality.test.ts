import { test, expect } from "bun:test";
import sharp, { type Sharp } from "sharp";
import { grade, measure } from "./quality";
import { empty, page, sortStack, validate, type Photo } from "./model";
// Hard-edged random blocks: sharp everywhere, with detail in both directions.
const size = 400,
  cell = 10;
let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const blocks = Array.from({ length: (size / cell) ** 2 }, () =>
  Math.round(60 + random() * 140),
);
const image = () =>
  sharp(
    Buffer.from(
      Array.from(
        { length: size * size },
        (_, i) =>
          blocks[
            Math.floor(Math.floor(i / size) / cell) * (size / cell) +
              Math.floor((i % size) / cell)
          ],
      ),
    ),
    { raw: { width: size, height: size, channels: 1 } },
  );
async function check(
  picture: Sharp,
  faces?: [number, number, number, number][],
) {
  const data = await picture.toColourspace("b-w").raw().toBuffer();
  return grade(measure(data, size, size, faces)).problems;
}
test("finds blur, motion, darkness and glare but accepts a sharp photo", async () => {
  expect(await check(image())).toEqual([]);
  expect(await check(image().blur(5))).toEqual(["Blurry"]);
  const kernel = Array.from({ length: 625 }, (_, i) =>
    Math.floor(i / 25) === 12 ? 1 : 0,
  );
  expect(
    await check(image().convolve({ width: 25, height: 25, kernel, scale: 25 })),
  ).toEqual(["Blurry"]);
  expect(await check(image().linear(0.2, 0))).toEqual(["Too dark"]);
  expect(await check(image().linear(2, 0))).toEqual(["Too bright"]);
});
test("finds a blurred face in a sharp photo, and allows a blurred background", async () => {
  const box = { left: 100, top: 100, width: 200, height: 200 };
  const over = async (base: Sharp, patch: Sharp) =>
    sharp(await base.png().toBuffer()).composite([
      {
        input: await sharp(await patch.png().toBuffer())
          .extract(box)
          .toBuffer(),
        left: 100,
        top: 100,
      },
    ]);
  const face: [number, number, number, number] = [0.3, 0.3, 0.7, 0.7];
  expect(await check(await over(image(), image().blur(6)), [face])).toEqual([
    "Face out of focus",
  ]);
  expect(await check(await over(image().blur(6), image()), [face])).toEqual([]);
});
test("scores follow both models, and problems lower them", () => {
  const good = { focus: 0.4, mean: 110, dark: 0, bright: 0 };
  const scores = { technical: 0.7, appeal: 4.9 };
  const score = grade(good, scores).score!;
  expect(score).toBeGreaterThan(50);
  expect(grade(good, { ...scores, appeal: 5.2 }).score!).toBeGreaterThan(score);
  expect(grade({ ...good, faceFocus: 0.07 }, scores)).toEqual({
    score: score - 20,
    problems: ["Face out of focus"],
  });
  expect(grade(good, { ...scores, technical: 0.4 }).problems).toEqual([
    "Low quality",
  ]);
  // A soft scene the model likes is not blurry.
  expect(grade({ ...good, focus: 0.1 }, scores).problems).toEqual([]);
  expect(grade()).toEqual({ problems: [] });
});
test("best first keeps trashed positions and puts ungraded photos last", () => {
  const b = empty();
  for (const id of ["a", "b", "c", "d", "e"])
    b.photos[id] = {
      path: id,
      w: 4,
      h: 3,
      date: 1,
      source: "EXIF",
      x: 0.5,
      y: 0.5,
      z: 1,
    } satisfies Photo;
  b.photos.b.trash = "hole";
  b.pages = [page(["a", "b", "c", "d"], "p"), page(["e"], "q")];
  const scores: Record<string, number> = { a: 20, d: 80 };
  sortStack(b, "p", (id) => scores[id] ?? -1);
  expect(b.pages[0].ids).toEqual(["d", "b", "a", "c"]);
  expect(b.pages[1].ids).toEqual(["e"]);
  validate(b);
});

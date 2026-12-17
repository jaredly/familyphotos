import { test, expect } from "bun:test";
import { produce } from "immer";
import {
  empty,
  geometry,
  move,
  live,
  changeContents,
  page,
  printable,
  pixels,
  validate,
  crop,
} from "./model";
function sample() {
  const b = empty();
  for (const path of "abcdefgh") {
    b.photos[path] = {
      path,
      w: 1200,
      h: 800,
      date: 0,
      source: "test",
      x: 0.5,
      y: 0.5,
      z: 1,
    };
    b.pages.push(page([path]));
  }
  return b;
}
test("merge in book order, reorder, extract and preserve edits on whole page moves", () => {
  const b = sample(),
    p = b.pages[0];
  p.name = "Vacation";
  move(b, ["d", "c", "b"], p.id);
  expect(p.ids.join("")).toBe("abcd");
  move(b, ["b"], p.id, "d");
  expect(p.ids.join("")).toBe("acbd");
  move(b, ["c", "d"], undefined, p.id);
  expect(b.pages[0].ids.join("")).toBe("cd");
  const next = produce(b, (d) => {
    move(d, ["a", "b"], undefined);
  });
  expect(next.pages.at(-1)?.name).toBe("Vacation");
  validate(next);
});
test("overflow promotion and reverse-order restoration survive compaction", () => {
  const b = sample(),
    p = b.pages[0];
  move(b, "bcdefgh".split(""), p.id);
  changeContents(b, () => {
    b.photos.b.trash = "hole";
    b.photos.c.trash = "hole";
  });
  expect(live(b, p).join("")).toBe("adefgh");
  for (const a of Object.values(b.photos)) a.trash = "hidden";
  expect(printable(b)).toHaveLength(0);
  for (const id of "hgfedcba") delete b.photos[id].trash;
  expect(live(b, p).join("")).toBe("abcdefgh");
});
test("layout coverage, bleed, gap limits, crop and page dimensions", () => {
  const b = sample();
  b.bleed = 0.125;
  expect(pixels(b)).toEqual([2475, 2475]);
  for (const w of [1, 8, 12])
    for (const layout of [0, 1])
      for (let n = 1; n <= 6; n++)
        for (const r of [0.2, 0.5, 0.8]) {
          b.w = w;
          const p = {
            ...page(Object.keys(b.photos).slice(0, n)),
            layout,
            ratios: Array(5).fill(r),
          };
          const { frames, bars } = geometry(b, p);
          expect(frames).toHaveLength(n);
          expect(bars).toHaveLength(n - 1);
          expect(frames.reduce((sum, f) => sum + f.w * f.h, 0)).toBeCloseTo(
            (w + 0.25) * 8.25,
          );
          for (const f of geometry(b, { ...p, border: true, gap: 0.5 })
            .frames) {
            expect(Math.min(f.w, f.h)).toBeGreaterThan(0);
            const c = crop(b.photos.a, f);
            expect(c.w + c.x + 0.0001).toBeGreaterThan(f.w);
            expect(c.h + c.y + 0.0001).toBeGreaterThan(f.h);
          }
        }
});

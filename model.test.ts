import { test, expect } from "bun:test";
import { produce } from "immer";
import {
  empty,
  gridChoices,
  frameCount,
  snapCenter,
  placed,
  splitStack,
  rotate,
  palette,
  geometry,
  move,
  live,
  changeContents,
  removeFromStack,
  setTrashed,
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

test("fit centers unused space and survives persistence and frame changes", () => {
  const b = sample(),
    a = b.photos.a;
  const square = { x: 0, y: 0, w: 8, h: 8 };
  Object.assign(a, { w: 1200, h: 600, x: 0, y: 1, z: 0.5 });
  validate(JSON.parse(JSON.stringify(b)));
  expect(crop(a, square)).toMatchObject({ w: 8, h: 4, x: 0, y: 2 });
  expect(crop({ ...a, w: 600, h: 1200 }, square)).toMatchObject({
    w: 4,
    h: 8,
    x: 2,
    y: 0,
  });
  expect(crop(a, { ...square, h: 4 })).toMatchObject({ w: 8, h: 4, zoom: 1 });
  expect(crop({ ...a, z: 0.75 }, square)).toMatchObject({
    w: 12,
    h: 6,
    x: 0,
    y: 1,
  });
  a.z = 0;
  expect(() => validate(b)).toThrow();
});

test("extract beside the source, promote overflow, and keep trash restorable", () => {
  const book = sample(),
    source = book.pages[0];
  move(book, [..."bcdefg"], source.id);
  source.name = "Trip";
  setTrashed(book, ["b"], true);
  expect(live(book, source)).toEqual([..."acdefg"]);
  setTrashed(book, ["b"], false);
  removeFromStack(book, source.id, "c");
  expect(book.pages.map((p) => live(book, p).join(""))).toEqual([
    "abdefg",
    "c",
    "h",
  ]);
  expect(source.name).toBe("Trip");
  removeFromStack(book, book.pages[1].id, "c");
  expect(book.pages).toHaveLength(3);
  setTrashed(book, ["c"], true);
  expect(printable(book)).toHaveLength(2);
  setTrashed(book, ["c"], false);
  expect(printable(book)[1].ids).toEqual(["c"]);
  validate(book);
});
test("extract overflow at the end without resetting the source layout", () => {
  const book = sample(),
    source = book.pages[0];
  move(book, [..."bcdefgh"], source.id);
  source.layout = 1;
  removeFromStack(book, source.id, "h");
  expect(source.layout).toBe(1);
  expect(book.pages[1].ids).toEqual(["h"]);
  validate(book);
});

test("large layouts honor overflow, gaps, rotation and saved effects", () => {
  const b = sample();
  for (const id of "ijklm") b.photos[id] = { ...b.photos.a, path: id };
  const p = page(Object.keys(b.photos));
  b.pages = [p];
  expect(placed(b, p)).toHaveLength(6);
  p.background = palette.Sepia;
  p.text.push({
    id: "title",
    text: "test",
    x: 0.5,
    y: 0.5,
    font: "Lora",
    size: 18,
    color: "#fff",
    effect: "outline",
    effectColor: palette.Black,
  });
  for (const capacity of [9, 12] as const) {
    p.capacity = capacity;
    for (const layout of [0, 1]) {
      p.layout = layout;
      p.gap = 0.5;
      p.border = true;
      const { frames } = geometry(b, p);
      expect(frames).toHaveLength(capacity);
      expect(placed(b, p)).toHaveLength(capacity);
      for (const f of frames) {
        expect(f.w).toBeCloseTo(frames[0].w);
        expect(f.h).toBeCloseTo(frames[0].h);
      }
      p.ratios = Array(11).fill(0.8);
      for (const f of geometry(b, p).frames)
        expect(Math.min(f.w, f.h)).toBeGreaterThan(0);
      p.ratios = [];
    }
  }
  const a = b.photos.a;
  a.x = 0.25;
  rotate(a, 1);
  expect(a.y).toBe(0.25);
  const c = crop(a, { x: 0, y: 0, w: 8, h: 8 });
  expect(c.h / c.w).toBeCloseTo(1.5);
  validate(JSON.parse(JSON.stringify(b)));
  rotate(a, -1);
  expect(a.x).toBe(0.25);
});
test("split at the hovered boundary preserves order, gaps and trashed entries", () => {
  const b = sample(),
    p = b.pages[0];
  move(b, [..."bcdefg"], p.id);
  p.background = palette.Black;
  setTrashed(b, ["e"], true);
  splitStack(b, p.id, "d");
  expect(b.pages.map((p) => p.ids.join(""))).toEqual(["abc", "defg", "h"]);
  expect(b.pages[1].background).toBe(palette.Black);
  expect(live(b, b.pages[1])).toEqual([..."dfg"]);
  p.thirds = true;
  for (const layout of [0, 1]) {
    p.layout = layout;
    p.border = true;
    const { frames } = geometry(b, p);
    expect(frames[0].w).toBeCloseTo(layout === 0 ? (8 - 2 * p.gap) / 3 : 8);
    expect(frames[0].h).toBeCloseTo(layout === 1 ? (8 - 2 * p.gap) / 3 : 8);
    validate(b);
  }
});

test("four-photo layouts put a strip of three below or beside the first photo", () => {
  const b = sample(),
    p = b.pages[0];
  move(b, [..."bcd"], p.id);
  p.border = true;
  p.gap = 0.1;
  for (const below of [true, false]) {
    p.layout = below ? 0 : 1;
    p.thirds = below;
    p.ratios = [0.65];
    const {
      frames: [large, ...strip],
      bars,
    } = geometry(b, p);
    const span = below ? "w" : "h",
      depth = below ? "h" : "w";
    expect(large[span]).toBeCloseTo(b[span]);
    expect(large[depth]).toBeCloseTo((b[depth] - p.gap) * 0.65);
    expect(bars).toHaveLength(3);
    expect(strip).toHaveLength(3);
    for (const f of strip) {
      expect(f[below ? "y" : "x"]).toBeCloseTo(large[depth] + p.gap);
      expect(f[span]).toBeCloseTo((b[span] - 2 * p.gap) / 3);
    }
    validate(JSON.parse(JSON.stringify(b)));
  }
});

test("partially filled grids separate slot count from printable images", () => {
  const b = sample();
  for (const path of "ijkl") b.photos[path] = { ...b.photos.a, path };
  for (const total of [6, 7, 8, 9, 10, 11, 12]) {
    const p = page(Object.keys(b.photos).slice(0, total));
    expect(gridChoices(total)).toEqual(
      total === 6 ? [6] : total <= 9 ? [6, 9] : [6, 9, 12],
    );
    for (const capacity of gridChoices(total)) {
      p.capacity = capacity;
      expect(frameCount(p, total)).toBe(capacity);
      expect(geometry(b, p).frames).toHaveLength(capacity);
      expect(placed(b, p)).toEqual(p.ids.slice(0, capacity));
    }
  }
});
test("a photo filling an empty slot keeps existing dividers", () => {
  const b = sample();
  const source = b.pages[0];
  move(b, [..."bcdefg"], source.id);
  source.capacity = 9;
  source.layout = 1;
  source.ratios = [0.45];
  move(b, ["h"], source.id);
  expect(source.ratios).toEqual([0.45]);
  expect(source.layout).toBe(1);
  expect(placed(b, source)).toHaveLength(8);
  expect(geometry(b, source).frames).toHaveLength(9);
});
test("text snaps independently within six screen pixels of the center", () => {
  expect(snapCenter(0.51, 500)).toBe(0.5);
  expect(snapCenter(0.49, 500)).toBe(0.5);
  expect(snapCenter(0.51, 1000)).toBe(0.51);
  expect(snapCenter(-0.1, 500)).toBe(0);
  expect(snapCenter(1.2, 500)).toBe(1);
});

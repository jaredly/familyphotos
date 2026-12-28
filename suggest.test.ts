import { test, expect } from "bun:test";
import { empty, page, live, reflowSpreads, validate, hasEdits } from "./model";
import {
  cut,
  emptyReview,
  groupPeople,
  stackPhotos,
  suggest,
  tree,
  unstacked,
  type Face,
  type Item,
} from "./suggest";
const hour = 3600_000,
  start = new Date(2025, 5, 1, 9).getTime();
const item = (id: string, date: number, extra: Partial<Item> = {}): Item => ({
  id,
  date,
  dated: true,
  ...extra,
});
const label = (activity: string, caption = activity) => ({
  caption,
  activity,
  setting: "park",
  objects: [],
});
function matrix(rows: number[][]) {
  return new Float32Array(rows.flat());
}
test("average linkage matches a direct implementation, including ties", () => {
  let seed = 5;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const n of [1, 2, 9, 30]) {
    const rows = Array.from({ length: n }, () => Array(n).fill(0));
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) rows[i][j] = rows[j][i] = random();
    let groups = rows.map((_, i) => [i]);
    while (true) {
      let best = 0.55,
        pair: number[] | undefined;
      groups.forEach((a, i) =>
        groups.slice(i + 1).forEach((b, k) => {
          const mean =
            a.flatMap((x) => b.map((y) => rows[x][y])).reduce((p, q) => p + q) /
            (a.length * b.length);
          if (mean >= best) [best, pair] = [mean, [i, i + 1 + k]];
        }),
      );
      if (!pair) break;
      groups[pair[0]].push(...groups[pair[1]]);
      groups = groups.filter((_, i) => i !== pair![1]);
    }
    const sorted = (g: number[][]) =>
      g.map((v) => v.sort((a, b) => a - b).join()).sort();
    expect(sorted(cut(tree(n, matrix(rows)), 0.55))).toEqual(sorted(groups));
  }
  const flat = cut(tree(20, new Float32Array(400)), -Infinity, 9);
  expect(flat.flat().sort((a, b) => a - b)).toEqual([...Array(20).keys()]);
  expect(Math.max(...flat.map((g) => g.length))).toBeLessThan(10);
  expect(cut(tree(0, new Float32Array()), 0)).toEqual([]);
});
test("moments split on time and distance and stay small", () => {
  const near: [number, number] = [40, -111],
    far: [number, number] = [40.1, -111];
  const items = [
    item("a", start, { gps: near }),
    item("b", start + 60_000, { gps: near }),
    item("c", start + 120_000, { gps: far }),
    item("d", start + 180_000, { gps: far }),
    item("e", start + 5 * hour),
    item("undated", start + 60_000, { dated: false }),
    ...Array.from({ length: 23 }, (_, i) =>
      item("m" + i, start + 48 * hour + i * 60_000),
    ),
  ];
  const found = suggest(items, [], [], emptyReview()).filter((s) =>
    s.kinds.includes("moment"),
  );
  const ids = found.map((s) => s.ids.join());
  expect(ids).toContain("a,b");
  expect(ids).toContain("c,d");
  expect(found.flatMap((s) => s.ids)).not.toContain("undated");
  expect(found.every((s) => s.ids.length > 1 && s.ids.length < 10)).toBe(true);
});
test("themes join photos months apart and dismissals hide them", () => {
  const items = ["soccer game", "birthday cake", "snow hike"].flatMap(
    (name, k) =>
      [0, 1, 2].map((i) =>
        item(name + i, start + (k * 3 + i * 40) * 24 * hour, {
          label: label(name),
        }),
      ),
  );
  const themes = suggest(items, [], [], emptyReview()).filter((s) =>
    s.kinds.includes("theme"),
  );
  expect(themes.map((s) => s.title).sort()).toEqual([
    "Birthday cake",
    "Snow hike",
    "Soccer game",
  ]);
  const review = { ...emptyReview(), dismissed: [themes[0].ids] };
  expect(suggest(items, [], [], review).map((s) => s.id)).not.toContain(
    themes[0].id,
  );
});
function faces() {
  const make = (who: number, i: number): Face => {
    const vector = new Float32Array(4);
    vector[who] = 1;
    return { key: "k" + who + i + "-0", photo: "p" + who + i, vector };
  };
  return [0, 1].flatMap((who) => [0, 1, 2, 3].map((i) => make(who, i)));
}
test("people keep names, merges and corrections when new faces arrive", () => {
  const all = faces(),
    review = emptyReview();
  const [first, second] = groupPeople(all, review);
  expect([first.faces.length, second.faces.length]).toEqual([4, 4]);
  review.people = [
    { id: "ann", name: "Ann", faces: ["k00-0", "k01-0", "k02-0"] },
  ];
  expect(groupPeople(all, review).find((p) => p.id === "ann")!.faces).toContain(
    "k03-0",
  );
  review.not["k03-0"] = ["ann"];
  expect(groupPeople(all, review).flatMap((p) => p.faces)).not.toContain(
    "k03-0",
  );
  review.people = [{ id: "ann", name: "Ann", faces: all.map((f) => f.key) }];
  expect(groupPeople(all, review)).toHaveLength(1);
});
test("people suggestions need exactly the same people", () => {
  const all = faces(),
    review = emptyReview();
  review.people = [
    { id: "a", name: "Ann", faces: all.slice(0, 4).map((f) => f.key) },
    { id: "b", name: "Ben", faces: all.slice(4).map((f) => f.key) },
  ];
  // Ben also appears in Ann's last photo.
  all.push({ key: "extra-0", photo: "p03", vector: all[4].vector });
  review.people[1].faces.push("extra-0");
  const items = [...new Set(all.map((f) => f.photo))].map((id, i) =>
    item(id, start + i * 5 * hour, {
      label: label(id < "p1" ? "swimming" : "baking"),
    }),
  );
  const found = suggest(items, all, groupPeople(all, review), review);
  const ann = found.filter((s) => s.title.startsWith("Ann"));
  expect(ann.length).toBeGreaterThan(0);
  expect(ann.every((s) => s.named)).toBe(true);
  expect(ann.flatMap((s) => s.ids)).not.toContain("p03");
});
test("stacking a suggestion names one page, keeps its place and leaves the pool", () => {
  const b = empty();
  for (const id of "abcde") {
    b.photos[id] = {
      path: id,
      w: 4,
      h: 3,
      date: 1,
      source: "EXIF",
      x: 0.5,
      y: 0.5,
      z: 1,
    };
    b.pages.push(page([id]));
  }
  b.pages[2].text = [];
  reflowSpreads(b);
  stackPhotos(b, ["d", "b"], "Lake");
  expect(b.pages.map((p) => p.ids.join(""))).toEqual(["a", "bd", "c", "e"]);
  expect(b.pages[1].name).toBe("Lake");
  expect(unstacked(b)).toEqual(["a", "c", "e"]);
  expect(live(b, b.pages[1])).toEqual(["b", "d"]);
  expect(hasEdits(b.pages[1])).toBe(false);
  validate(b);
});

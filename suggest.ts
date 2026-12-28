import { live, move, type Book } from "./model";
// Grouping logic only: no files, no network. Runs in suggest-worker.ts.
export type Label = {
  caption: string;
  setting: string;
  activity: string;
  objects: string[];
};
export type Face = { key: string; photo: string; vector: Float32Array };
export type Item = {
  id: string;
  date: number;
  // False when the date is only the file's modified time.
  dated: boolean;
  gps?: [number, number];
  print?: Float32Array;
  label?: Label;
};
export type Kind = "moment" | "theme" | "people" | "place";
export type Suggestion = {
  id: string;
  kinds: Kind[];
  ids: string[];
  title: string;
  reason: string;
  score: number;
  // The title uses people's names, so keep it over a generated one.
  named?: boolean;
};
export type Person = { id: string; name: string; faces: string[] };
export type Review = {
  dismissed: string[][];
  people: Person[];
  // Face key to the people it was explicitly removed from.
  not: Record<string, string[]>;
  // Photos to leave out of the low-quality list.
  kept: string[];
};
export const emptyReview = (): Review => ({
  dismissed: [],
  people: [],
  not: {},
  kept: [],
});
// Tuned on one album. See docs/research/autoclassifier.md.
const themeCut = 0.15,
  peopleCut = 0.05,
  faceCut = 0.4,
  minFaces = 3,
  maxStack = 9,
  momentGap = 3600_000;

// A photo on a page of its own is unstacked.
export const unstacked = (b: Book) =>
  b.pages
    .map((p) => live(b, p))
    .flatMap((ids) => (ids.length === 1 ? ids : []));
export function stackPhotos(b: Book, ids: string[], name: string) {
  const chosen = new Set(ids);
  const first = b.pages.find((p) => live(b, p).some((id) => chosen.has(id)));
  if (!first || ids.length < 2) return;
  move(b, ids, undefined, first.id);
  const made = b.pages.find((p) => p.ids.includes(ids[0]))!;
  made.name = name;
}

type Node = { size: number; sim: number; kids?: [Node, Node]; leaf?: number };
// Average linkage by nearest-neighbor chain, O(n²). Overwrites sim.
export function tree(n: number, sim: Float32Array): Node | undefined {
  const nodes: Node[] = Array.from({ length: n }, (_, leaf) => ({
    size: 1,
    sim: Infinity,
    leaf,
  }));
  const active = new Set(nodes.keys());
  const chain: number[] = [];
  while (active.size > 1) {
    if (!chain.length) chain.push(active.values().next().value!);
    const a = chain[chain.length - 1],
      previous = chain[chain.length - 2];
    // Prefer the previous link on ties, otherwise the chain can cycle.
    let best = previous ?? -1,
      top = previous === undefined ? -Infinity : sim[a * n + previous];
    for (const k of active)
      if (k !== a && sim[a * n + k] > top) {
        top = sim[a * n + k];
        best = k;
      }
    if (best !== previous) {
      chain.push(best);
      continue;
    }
    chain.length -= 2;
    const x = nodes[a],
      y = nodes[best],
      size = x.size + y.size;
    for (const k of active)
      if (k !== a && k !== best)
        sim[a * n + k] = sim[k * n + a] =
          (sim[a * n + k] * x.size + sim[best * n + k] * y.size) / size;
    nodes[a] = { size, sim: top, kids: [x, y] };
    active.delete(best);
  }
  return n ? nodes[active.values().next().value!] : undefined;
}
export function cut(root: Node | undefined, least: number, max = Infinity) {
  const out: number[][] = [],
    stack = root ? [root] : [];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.kids && (node.sim < least || node.size > max)) {
      stack.push(...node.kids);
      continue;
    }
    const leaves: number[] = [],
      inner = [node];
    while (inner.length) {
      const next = inner.pop()!;
      if (next.kids) inner.push(...next.kids);
      else leaves.push(next.leaf!);
    }
    out.push(leaves.sort((a, b) => a - b));
  }
  return out;
}
function dot(a: Float32Array, b: Float32Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
function unit(v: Float32Array) {
  const size = Math.sqrt(dot(v, v)) || 1;
  return v.map((x) => x / size);
}
export function km(a: [number, number], b: [number, number]) {
  const r = Math.PI / 180;
  const x = (b[1] - a[1]) * r * Math.cos(((a[0] + b[0]) / 2) * r);
  return 6371 * Math.hypot(x, (b[0] - a[0]) * r);
}
const ignored = new Set(
  "a an the of in on and with at to for is are near while by from two three their his her".split(
    " ",
  ),
);
function words(items: Item[]) {
  const docs = items.map(({ label: l }) => {
    const counts = new Map<string, number>();
    if (l)
      for (const w of [l.caption, l.activity, l.setting, ...l.objects]
        .join(" ")
        .toLowerCase()
        .match(/\p{L}+/gu) ?? [])
        if (!ignored.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
    return counts;
  });
  const seen = new Map<string, number>();
  for (const d of docs)
    for (const w of d.keys()) seen.set(w, (seen.get(w) ?? 0) + 1);
  return docs.map((d) => {
    const v = new Map<string, number>();
    let sum = 0;
    for (const [w, k] of d) {
      const x = (1 + Math.log(k)) * Math.log(items.length / seen.get(w)!);
      v.set(w, x);
      sum += x * x;
    }
    const size = Math.sqrt(sum) || 1;
    for (const [w, x] of v) v.set(w, x / size);
    return v;
  });
}
// Visual and caption similarity with a weak penalty for distance in time.
export function affinity(items: Item[]) {
  const n = items.length,
    sim = new Float32Array(n * n);
  const prints = items.flatMap((a) => a.print ?? []);
  const mean = new Float32Array(prints[0]?.length ?? 0);
  for (const p of prints) p.forEach((x, i) => (mean[i] += x / prints.length));
  const visual = items.map(
    (a) => a.print && unit(a.print.map((x, i) => x - mean[i])),
  );
  const text = words(items);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const a = items[i],
        b = items[j],
        va = visual[i],
        vb = visual[j];
      let look = va && vb ? dot(va, vb) : 0;
      if (a.label && b.label) {
        let same = 0;
        for (const [w, x] of text[i]) same += x * (text[j].get(w) ?? 0);
        look = va && vb ? 0.6 * look + 0.6 * same : same;
      }
      const hours =
        a.dated && b.dated ? Math.abs(a.date - b.date) / 3600_000 : 24 * 30;
      sim[i * n + j] = sim[j * n + i] = look - 0.03 * Math.log2(1 + hours);
    }
  return sim;
}
// Saved people keep their faces. New faces join the person most of their cluster belongs to.
export function groupPeople(faces: Face[], review: Review): Person[] {
  const n = faces.length,
    sim = new Float32Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      sim[i * n + j] = sim[j * n + i] = dot(faces[i].vector, faces[j].vector);
  const known = new Set(faces.map((f) => f.key));
  const owner = new Map<string, string>();
  const out = new Map<string, Person>();
  for (const p of review.people) {
    out.set(p.id, { ...p, faces: p.faces.filter((f) => known.has(f)) });
    for (const f of p.faces) owner.set(f, p.id);
  }
  const loose: Person[] = [];
  for (const group of cut(tree(n, sim), faceCut)) {
    const keys = group.map((i) => faces[i].key),
      votes = new Map<string, number>();
    for (const k of keys) {
      const id = owner.get(k);
      if (id) votes.set(id, (votes.get(id) ?? 0) + 1);
    }
    const winner = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
    const rest = keys.filter((k) => !owner.has(k));
    if (winner)
      out
        .get(winner)!
        .faces.push(...rest.filter((k) => !review.not[k]?.includes(winner)));
    else if (rest.length >= minFaces)
      loose.push({ id: "auto:" + rest[0], name: "", faces: rest });
  }
  return [...out.values(), ...loose]
    .filter((p) => p.faces.length)
    .sort((a, b) => b.faces.length - a.faces.length);
}
const settings: Record<string, string> = {
  home: "At home",
  yard: "In the yard",
  beach: "Beach",
  mountains_or_trail: "On the trail",
  park: "Park",
  city: "In the city",
  restaurant: "Eating out",
  event_venue: "Event",
  vehicle: "On the road",
  school_or_work: "School or work",
};
const dayName = (t: number) =>
  new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
function shared(values: string[], total: number) {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 2 && best[1] >= total / 2 ? best[0] : "";
}
function subject(items: Item[]) {
  const activity = shared(
    items.map(
      (a) => a.label?.activity.trim().toLowerCase().replaceAll("_", " ") ?? "",
    ),
    items.length,
  );
  if (activity) return activity[0].toUpperCase() + activity.slice(1);
  return (
    settings[
      shared(
        items.map((a) => a.label?.setting ?? ""),
        items.length,
      )
    ] ?? ""
  );
}
function dates(items: Item[]) {
  const t = items.filter((a) => a.dated).map((a) => a.date);
  if (!t.length) return "Unknown date";
  const from = dayName(Math.min(...t)),
    to = dayName(Math.max(...t));
  return from === to ? from : from + " – " + to;
}
const days = (items: Item[]) =>
  new Set(
    items.filter((a) => a.dated).map((a) => new Date(a.date).toDateString()),
  ).size;
function overlap(a: string[], b: string[]) {
  const set = new Set(a),
    both = b.filter((id) => set.has(id)).length;
  return { both, jaccard: both / (a.length + b.length - both) };
}
export function suggest(
  input: Item[],
  faces: { key: string; photo: string }[],
  people: Person[],
  review: Review,
): Suggestion[] {
  const items = [...input].sort((a, b) => a.date - b.date),
    n = items.length,
    sim = affinity(items);
  const found: Suggestion[] = [];
  const groups = (at: number[], least: number) => {
    const part = new Float32Array(at.length ** 2);
    at.forEach((i, x) =>
      at.forEach((j, y) => (part[x * at.length + y] = sim[i * n + j])),
    );
    return cut(tree(at.length, part), least, maxStack).map((g) =>
      g.map((x) => at[x]),
    );
  };
  function add(
    kind: Kind,
    at: number[],
    least: number,
    title: string,
    reason: string,
    named = false,
  ) {
    if (at.length < least) return;
    let total = 0;
    for (const i of at) for (const j of at) if (i < j) total += sim[i * n + j];
    const ids = at.map((i) => items[i].id);
    found.push({
      id: kind + ":" + ids.join(),
      kinds: [kind],
      ids,
      title,
      reason,
      named,
      score:
        total / ((at.length * (at.length - 1)) / 2) +
        0.05 * Math.min(6, at.length),
    });
  }
  const pick = (at: number[]) => at.map((i) => items[i]);

  // Moments: close in time and place.
  let run: number[] = [];
  const close = () => {
    for (const g of groups(run, -Infinity)) {
      const own = pick(g),
        minutes = Math.round((own[own.length - 1].date - own[0].date) / 60_000);
      add(
        "moment",
        g,
        2,
        subject(own) || dayName(own[0].date),
        dayName(own[0].date) +
          " · " +
          (minutes < 1
            ? "within a minute"
            : minutes < 60
              ? "within " + minutes + " min"
              : "within " + Math.ceil(minutes / 60) + " hours"),
      );
    }
    run = [];
  };
  items.forEach((a, i) => {
    if (!a.dated) return;
    const last = items[run[run.length - 1]];
    if (
      last &&
      (a.date - last.date > momentGap ||
        (a.gps && last.gps && km(a.gps, last.gps) > 1))
    )
      close();
    run.push(i);
  });
  close();

  // Themes: alike at any date.
  const all = items.flatMap((a, i) => (a.print || a.label ? [i] : []));
  for (const g of groups(all, themeCut)) {
    const own = pick(g),
      count = days(own),
      about = subject(own);
    add(
      "theme",
      g,
      2,
      about || dates(own),
      (count > 1
        ? "Similar photos over " + count + " days"
        : "Similar photos") +
        " · " +
        dates(own),
    );
  }

  // People: exactly the same people, then split by activity and period.
  const where = new Map(faces.map((f) => [f.key, f.photo]));
  const present = new Map<string, Set<Person>>();
  for (const p of people)
    for (const f of p.faces) {
      const photo = where.get(f);
      if (photo) present.set(photo, (present.get(photo) ?? new Set()).add(p));
    }
  const casts = new Map<string, { who: Person[]; at: number[] }>();
  items.forEach((a, i) => {
    const who = [...(present.get(a.id) ?? [])].sort((x, y) =>
      x.id.localeCompare(y.id),
    );
    if (!who.length) return;
    const key = who.map((p) => p.id).join();
    casts.set(key, { who, at: [...(casts.get(key)?.at ?? []), i] });
  });
  for (const { who, at } of casts.values()) {
    const named = who.every((p) => p.name),
      names = who.map((p) => p.name),
      label = named
        ? names.length > 1
          ? names.slice(0, -1).join(", ") + " & " + names[names.length - 1]
          : names[0]
        : who.length > 1
          ? "Same " + who.length + " people"
          : "Same person";
    for (const g of groups(at, peopleCut)) {
      const about = subject(pick(g));
      add(
        "people",
        g,
        3,
        named ? label + (about ? " · " + about : "") : about || dates(pick(g)),
        label + " · " + dates(pick(g)),
        named,
      );
    }
  }

  // Places: repeat visits. The busiest one is usually home, which says little.
  const spots: { at: number[]; center: [number, number] }[] = [];
  items.forEach((a, i) => {
    if (!a.gps) return;
    const spot = spots.find((p) => km(p.center, a.gps!) < 0.15);
    if (spot) spot.at.push(i);
    else spots.push({ at: [i], center: a.gps });
  });
  const mapped = spots.reduce((sum, p) => sum + p.at.length, 0);
  for (const { at } of spots) {
    if (at.length > 30 && at.length > mapped * 0.15) continue;
    if (days(pick(at)) < 2) continue;
    for (const g of groups(at, -Infinity)) {
      const own = pick(g),
        visits = days(own);
      if (visits > 1)
        add(
          "place",
          g,
          3,
          subject(own) || dates(own),
          "Same place · " + visits + " days",
        );
    }
  }

  const kept: Suggestion[] = [];
  for (const s of found.sort((a, b) => b.score - a.score)) {
    if (
      review.dismissed.some((d) => overlap(d, s.ids).both >= 0.8 * s.ids.length)
    )
      continue;
    // Show nearly equal groups once, under every kind that found them. A people
    // group promises exactly who is in it, so it only joins an identical group.
    const same = kept.find(
      (k) =>
        overlap(k.ids, s.ids).jaccard >=
        ([...k.kinds, ...s.kinds].includes("people") ? 1 : 0.75),
    );
    if (!same) {
      kept.push(s);
      continue;
    }
    if (!same.kinds.includes(s.kinds[0])) same.kinds.push(s.kinds[0]);
    if (s.named && !same.named)
      Object.assign(same, { title: s.title, reason: s.reason, named: true });
  }
  return kept;
}

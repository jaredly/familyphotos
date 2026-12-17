export type Photo = {
  path: string;
  w: number;
  h: number;
  date: number;
  source: string;
  x: number;
  y: number;
  z: number;
  trash?: "hole" | "hidden";
};
export type Layer = {
  id: string;
  text: string;
  font: string;
  size: number;
  color: string;
  x: number;
  y: number;
};
export type Page = {
  id: string;
  name: string;
  ids: string[];
  layout: number;
  ratios: number[];
  gap: number;
  border: boolean;
  text: Layer[];
};
export type Book = {
  version: 1;
  w: number;
  h: number;
  bleed: number;
  photos: Record<string, Photo>;
  pages: Page[];
};
export const uid = () => crypto.randomUUID();
export const page = (ids: string[]): Page => ({
  id: uid(),
  name: "",
  ids,
  layout: 0,
  ratios: [],
  gap: 0.05,
  border: false,
  text: [],
});
export const empty = (): Book => ({
  version: 1,
  w: 8,
  h: 8,
  bleed: 0,
  photos: {},
  pages: [],
});
export const live = (b: Book, p: Page) =>
  p.ids.filter((id) => !b.photos[id].trash);
export const printable = (b: Book) => b.pages.filter((p) => live(b, p).length);
export const clamp = (v: number, min = 0, max = 1) =>
  Math.max(min, Math.min(max, v));
export const pixels = (b: Book) =>
  [b.w, b.h].map((v) => Math.round((v + 2 * b.bleed) * 300));
export function validate(b: Book) {
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  const unit = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
  if (
    b.version !== 1 ||
    ![b.w, b.h].every((n) => positive(n) && n >= 1 && n <= 40) ||
    !unit(b.bleed) ||
    !Array.isArray(b.pages) ||
    !b.photos
  )
    throw Error("Invalid project settings");
  const seen = new Set<string>(),
    pages = new Set<string>();
  for (const p of b.pages) {
    if (
      typeof p.id !== "string" ||
      !Array.isArray(p.ids) ||
      !p.id ||
      pages.has(p.id) ||
      !p.ids.length ||
      typeof p.name !== "string" ||
      ![0, 1].includes(p.layout) ||
      !p.ratios.every(unit) ||
      !unit(p.gap) ||
      !p.text.every(
        (t) =>
          typeof t.text === "string" &&
          ["Lora", "Inter Variable", "Caveat"].includes(t.font) &&
          typeof t.id === "string" &&
          typeof t.color === "string" &&
          unit(t.x) &&
          unit(t.y) &&
          positive(t.size),
      )
    )
      throw Error("Invalid page");
    pages.add(p.id);
    for (const id of p.ids) {
      const a = b.photos[id];
      if (
        seen.has(id) ||
        !a ||
        !positive(a.w) ||
        !positive(a.h) ||
        !unit(a.x) ||
        !unit(a.y) ||
        !positive(a.z) ||
        a.z > 15 ||
        typeof a.path !== "string" ||
        (a.trash && !["hole", "hidden"].includes(a.trash))
      )
        throw Error("Invalid photo record");
      seen.add(id);
    }
  }
  if (seen.size !== Object.keys(b.photos).length)
    throw Error("Unassigned photo");
}
// Keep trashed entries in sequence even after compaction, so restore order is unambiguous.
export function changeContents(b: Book, fn: () => void) {
  const counts = new Map(
    b.pages.map((p) => [p.id, Math.min(6, live(b, p).length)]),
  );
  fn();
  for (const p of b.pages) {
    const count = Math.min(6, live(b, p).length);
    if (count && counts.get(p.id) && count !== counts.get(p.id)) {
      p.layout = 0;
      p.ratios = [];
    }
  }
}
export function move(
  b: Book,
  ids: string[],
  target: string | undefined,
  at?: string,
) {
  const chosen = new Set(ids);
  if (at && chosen.has(at)) return;
  const ordered = b.pages
    .flatMap((p) => live(b, p))
    .filter((id) => chosen.has(id));
  if (!ordered.length) return;
  const whole = b.pages.find((p) => {
    const a = live(b, p);
    return a.length === ordered.length && a.every((id) => chosen.has(id));
  });
  if (whole && whole.id === target && !at) return;
  if (!target && whole && whole.id === at) return;
  changeContents(b, () => {
    const preserve = !target && whole;
    for (const p of b.pages)
      if (p !== preserve && p.ids.some((id) => chosen.has(id)))
        p.ids = p.ids.filter((id) => !chosen.has(id));
    if (target) {
      const p = b.pages.find((p) => p.id === target)!;
      p.ids.splice(at ? p.ids.indexOf(at) : p.ids.length, 0, ...ordered);
    } else {
      if (preserve) b.pages.splice(b.pages.indexOf(preserve), 1);
      b.pages.splice(
        at ? b.pages.findIndex((p) => p.id === at) : b.pages.length,
        0,
        preserve || page(ordered),
      );
    }
    for (let i = b.pages.length - 1; i >= 0; i--)
      if (!b.pages[i].ids.length) b.pages.splice(i, 1);
  });
}
export function removeFromStack(book: Book, pageId: string, photoId: string) {
  const index = book.pages.findIndex((p) => p.id === pageId);
  const page = book.pages[index];
  if (!page) return;
  const ids = live(book, page);
  if (ids.length < 2 || !ids.includes(photoId)) return;
  move(book, [photoId], undefined, book.pages[index + 1]?.id);
}

export function setTrashed(book: Book, ids: string[], trash: boolean) {
  changeContents(book, () => {
    for (const id of ids) {
      if (trash) book.photos[id].trash = "hole";
      else delete book.photos[id].trash;
    }
  });
}
export type Rect = { x: number; y: number; w: number; h: number };
export type Divider = Rect & { axis: "x" | "y"; index: number; r: number };
export function geometry(b: Book, p: Page) {
  const n = Math.min(6, live(b, p).length),
    frames: Rect[] = [],
    bars: Divider[] = [];
  const gap = p.border ? Math.min(p.gap, Math.min(b.w, b.h) / 12) : 0;
  // Each group is a strip perpendicular to its parent split.
  const groups = [
    [],
    [1],
    [1, 1],
    [1, 2],
    p.layout ? [1, 3] : [2, 2],
    p.layout ? [1, 2, 2] : [2, 3],
    [3, 3],
  ][n];
  function split(box: Rect, parts: number[], horizontal: boolean) {
    if (parts.length === 1) {
      if (parts[0] > 1) split(box, Array(parts[0]).fill(1), !horizontal);
      else frames.push(box);
      return;
    }
    const axis = horizontal ? "x" : "y",
      dim = horizontal ? "w" : "h",
      index = bars.length;
    const r = clamp(p.ratios[index] ?? 1 / parts.length, 0.2, 0.8);
    const cut = (box[dim] - gap) * r;
    bars.push({ ...box, index, axis, r, [axis]: box[axis] + cut + gap / 2 });
    split({ ...box, [dim]: cut }, [parts[0]], horizontal);
    split(
      { ...box, [axis]: box[axis] + cut + gap, [dim]: box[dim] - cut - gap },
      parts.slice(1),
      horizontal,
    );
  }
  if (n)
    split(
      { x: 0, y: 0, w: b.w, h: b.h },
      groups,
      n <= 3 ? !p.layout : !!p.layout,
    );
  const d = b.bleed;
  return {
    bars,
    frames: frames.map((f) => {
      const left = f.x === 0 ? d : 0,
        top = f.y === 0 ? d : 0;
      return {
        x: f.x + d - left,
        y: f.y + d - top,
        w: f.w + left + (f.x + f.w > b.w - 0.00001 ? d : 0),
        h: f.h + top + (f.y + f.h > b.h - 0.00001 ? d : 0),
      };
    }),
  };
}
// Zoom is relative to cover. Recompute the fit limit when a frame changes.
export function fitZoom(a: Photo, f: Rect) {
  const x = f.w / a.w,
    y = f.h / a.h;
  return Math.min(x, y) / Math.max(x, y);
}
export function crop(a: Photo, f: Rect) {
  const zoom = Math.max(a.z, fitZoom(a, f));
  const scale = Math.max(f.w / a.w, f.h / a.h) * zoom,
    w = a.w * scale,
    h = a.h * scale;
  return {
    w,
    h,
    zoom,
    x: w <= f.w ? (f.w - w) / 2 : clamp(f.w / 2 - w * a.x, f.w - w, 0),
    y: h <= f.h ? (f.h - h) / 2 : clamp(f.h / 2 - h * a.y, f.h - h, 0),
    scale,
  };
}

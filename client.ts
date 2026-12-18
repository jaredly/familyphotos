import {
  crop,
  geometry,
  placed,
  pixels,
  printable,
  type Book,
  type Page,
} from "./model";
export const fonts = ["Inter Variable", "Lora", "Caveat"];
export const src = (s: string, id: string, size = 360) =>
  "/photo?s=" + s + "&id=" + encodeURIComponent(id) + "&size=" + size;
export async function api(
  action: string,
  s = "",
  data: any = {},
  signal?: AbortSignal,
) {
  const response = await fetch(
    "/" +
      action.replace("&", "?") +
      (action.includes("&") ? "&" : "?") +
      "s=" +
      s,
    {
      method: "POST",
      headers: { "X-Folio": "1" },
      body: data instanceof Blob ? data : JSON.stringify(data),
      signal,
    },
  );
  if (!response.ok) throw Error(await response.text());
  return response.json();
}
export function warnings(b: Book, p: Page) {
  const frames = geometry(b, p).frames;
  const out: string[] = [];
  if (
    placed(b, p).some((id, i) => crop(b.photos[id], frames[i]).scale * 300 > 1)
  )
    out.push("Low resolution");
  if (
    p.text.some((t) => {
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.font = t.size + 'px "' + t.font + '"';
      return (
        t.x * b.w < ctx.measureText(t.text).width / 144 ||
        (1 - t.x) * b.w < ctx.measureText(t.text).width / 144 ||
        Math.min(t.y, 1 - t.y) * b.h < t.size / 144
      );
    })
  )
    out.push("Text crosses trim");
  return out.join(" · ");
}
export async function exportBook(
  b: Book,
  s: string,
  progress: (label: string) => void,
  signal: AbortSignal,
) {
  const pages = printable(b);
  progress("Checking photos and fonts…");
  for (const font of new Set(pages.flatMap((p) => p.text.map((t) => t.font))))
    await document.fonts.load('16px "' + font + '"');
  const key = await api("begin", s, {}, signal);
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = pixels(b);
  const ctx = canvas.getContext("2d")!;
  const scale = canvas.width / (b.w + 2 * b.bleed),
    vertical = canvas.height / (b.h + 2 * b.bleed);
  try {
    for (const [i, p] of pages.entries()) {
      signal.throwIfAborted();
      progress("Rendering page " + (i + 1) + " of " + pages.length);
      ctx.fillStyle = p.background ?? "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const frames = geometry(b, p).frames;
      for (const [j, id] of placed(b, p).entries()) {
        const a = b.photos[id],
          f = frames[j],
          c = crop(a, f);
        try {
          const response = await fetch(src(s, id, 0), { signal });
          if (!response.ok) throw Error();
          const img = await createImageBitmap(await response.blob());
          const x = Math.round(f.x * scale),
            y = Math.round(f.y * vertical);
          ctx.save();
          ctx.beginPath();
          ctx.rect(
            x,
            y,
            Math.round((f.x + f.w) * scale) - x,
            Math.round((f.y + f.h) * vertical) - y,
          );
          ctx.clip();
          const left =
            c.w < f.w ? (f.x + c.x) * scale : Math.min(x, (f.x + c.x) * scale);
          const top =
            c.h < f.h
              ? (f.y + c.y) * vertical
              : Math.min(y, (f.y + c.y) * vertical);
          const width = c.w < f.w ? c.w * scale : Math.ceil(c.w * scale + 0.5);
          const height =
            c.h < f.h ? c.h * vertical : Math.ceil(c.h * vertical + 0.5);
          const turns = a.turns ?? 0;
          ctx.translate(left + width / 2, top + height / 2);
          ctx.rotate((turns * Math.PI) / 2);
          const [dw, dh] = turns % 2 ? [height, width] : [width, height];
          ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
          img.close();
        } catch {
          throw Error("Cannot render page " + (i + 1) + " · " + a.path);
        }
      }
      for (const t of p.text) {
        const font = (t.size * scale) / 72 + 'px "' + t.font + '"';
        await document.fonts.load(font, t.text);
        ctx.save();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = font;
        ctx.fillStyle = t.color;
        const x = (b.bleed + t.x * b.w) * scale,
          y = (b.bleed + t.y * b.h) * vertical;
        const em = (t.size * scale) / 72,
          color = t.effectColor ?? "#000000";
        if (t.effect === "outline") {
          ctx.strokeStyle = color;
          ctx.lineWidth = em * 0.08;
          ctx.lineJoin = "round";
          ctx.strokeText(t.text, x, y);
        } else if (t.effect === "shadow") {
          ctx.shadowColor = color;
          ctx.shadowOffsetX = ctx.shadowOffsetY = em * 0.06;
          ctx.shadowBlur = em * 0.1;
        }
        ctx.fillText(t.text, x, y);
        ctx.restore();
      }
      const png = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) =>
          blob
            ? resolve(blob)
            : reject(Error("Page too large for this browser")),
        ),
      );
      await api("render&key=" + key, s, png, signal);
    }
    signal.throwIfAborted();
    return "/zip?s=" + s + "&key=" + key;
  } catch (e) {
    await api("cancel&key=" + key, s);
    throw e;
  } finally {
    canvas.width = 0;
  }
}

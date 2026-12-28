import { useEffect, useState, useRef, type PointerEvent } from "react";
import {
  Move,
  RotateCw,
  Scissors,
  CopyMinus,
  Type,
  RotateCcw,
  Trash2,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  Square,
  ArrowLeft,
} from "lucide-react";
import {
  geometry,
  frameCount,
  gridChoices,
  snapCenter,
  snapDivider,
  rotate,
  palette,
  splitStack,
  type Layer,
  removeFromStack,
  setTrashed,
  crop,
  fitZoom,
  clamp,
  uid,
  live,
  printable,
  type Book,
  type Page,
  type Photo,
} from "./model";
import { src, fonts, warnings } from "./client";
import type { Edit } from "./history";
const pct = (x: number) => 100 * x + "%";
function layoutTitles(count: number) {
  if (count === 4)
    return [
      "2 × 2 grid",
      "One large, three on the right",
      "One large, three below",
    ];
  const titles = ["Layout 1", "Layout 2"];
  if (count === 3) titles.push("Vertical thirds", "Horizontal thirds");
  return titles;
}
type Props = {
  b: Book;
  p: Page;
  s: string;
  edit?: Edit;
  trim?: boolean;
  imageSize?: number;
  layer?: string;
  choose?: (id: string) => void;
  focus?: (id: string) => void;
  context?: (id: string, x: number, y: number) => void;
};
function swap(edit: Edit, page: string, first: string, second: string) {
  edit((b) => {
    const ids = b.pages.find((p) => p.id === page)!.ids,
      a = ids.indexOf(first),
      z = ids.indexOf(second);
    if (a >= 0 && z >= 0) [ids[a], ids[z]] = [ids[z], ids[a]];
  });
}
function drag(
  e: PointerEvent,
  fn: (dx: number, dy: number, bypass: boolean) => void,
  onEnd?: () => void,
) {
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX,
    startY = e.clientY;
  function move(m: globalThis.PointerEvent) {
    fn(m.clientX - startX, m.clientY - startY, m.altKey);
  }
  function stop() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("blur", stop);
    onEnd?.();
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("blur", stop);
}
export function Sheet({
  b,
  p,
  s,
  edit,
  trim,
  choose,
  layer,
  focus,
  imageSize = 1600,
  context,
}: Props) {
  const { frames, bars } = geometry(b, p),
    ids = live(b, p),
    d = b.bleed,
    W = b.w + 2 * d,
    H = b.h + 2 * d;
  const ref = useRef<HTMLDivElement>(null);
  const scale = () => ref.current!.clientWidth / W;
  const [guides, setGuides] = useState<{ x?: number; y?: number }>();
  function update(fn: (p: Page) => void, key: string) {
    edit?.((book) => {
      fn(book.pages.find((q) => q.id === p.id)!);
    }, key);
  }
  return (
    <div
      className="paper"
      style={{
        backgroundColor: p.background,
        aspectRatio: trim ? b.w / b.h : W / H,
      }}
    >
      <div
        className="sheet"
        ref={ref}
        style={
          trim
            ? {
                left: pct(-d / b.w),
                top: pct(-d / b.h),
                width: pct(W / b.w),
                height: pct(H / b.h),
              }
            : {}
        }
      >
        {frames.slice(0, ids.length).map((f, i) => {
          const id = ids[i],
            a = b.photos[id],
            c = crop(a, f),
            turns = a.turns ?? 0;
          function change(fn: (a: Photo) => void, key: string) {
            edit?.((book) => {
              fn(book.photos[id]);
            }, key);
          }
          return (
            <div
              key={id}
              className="frame"
              onContextMenu={(e) => {
                if (edit && context) {
                  e.preventDefault();
                  context(id, e.clientX, e.clientY);
                }
              }}
              style={{
                left: pct(f.x / W),
                top: pct(f.y / H),
                width: pct(f.w / W),
                height: pct(f.h / H),
                cursor: edit ? "grab" : "default",
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (edit)
                  swap(edit, p.id, e.dataTransfer.getData("text/plain"), id);
              }}
              onPointerDown={(e) => {
                if (!edit || e.button !== 0 || e.ctrlKey) return;
                focus?.(id);
                choose?.("");
                const k = scale(),
                  key = "drag:" + uid();
                drag(e, (dx, dy) =>
                  change((photo) => {
                    photo.x =
                      c.w <= f.w
                        ? 0.5
                        : clamp(
                            (f.w / 2 - c.x - dx / k) / c.w,
                            f.w / 2 / c.w,
                            1 - f.w / 2 / c.w,
                          );
                    photo.y =
                      c.h <= f.h
                        ? 0.5
                        : clamp(
                            (f.h / 2 - c.y - dy / k) / c.h,
                            f.h / 2 / c.h,
                            1 - f.h / 2 / c.h,
                          );
                  }, key),
                );
              }}
              onWheel={(e) => {
                if (!edit) return;
                focus?.(id);
                const rect = e.currentTarget.getBoundingClientRect(),
                  x = (e.clientX - rect.left) / scale(),
                  y = (e.clientY - rect.top) / scale();
                change((photo) => {
                  photo.z = clamp(
                    c.zoom * Math.exp(-e.deltaY * 0.002),
                    fitZoom(a, f),
                    15,
                  );
                  const r = photo.z / c.zoom;
                  photo.x =
                    c.w * r <= f.w
                      ? 0.5
                      : clamp((f.w / 2 - x + (x - c.x) * r) / (c.w * r));
                  photo.y =
                    c.h * r <= f.h
                      ? 0.5
                      : clamp((f.h / 2 - y + (y - c.y) * r) / (c.h * r));
                }, "zoom" + id);
              }}
            >
              <img
                draggable={false}
                alt={a.path}
                src={src(s, id, imageSize)}
                style={{
                  width: pct((turns % 2 ? c.h : c.w) / f.w),
                  height: pct((turns % 2 ? c.w : c.h) / f.h),
                  left: pct((c.x + c.w / 2) / f.w),
                  top: pct((c.y + c.h / 2) / f.h),
                  transform:
                    "translate(-50%,-50%) rotate(" + turns * 90 + "deg)",
                }}
              />
              {edit && ids.length > 1 && (
                <button
                  className="handle"
                  title="Drag to swap"
                  draggable
                  onPointerDown={(e) => e.stopPropagation()}
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", id)}
                >
                  <Move />
                </button>
              )}
            </div>
          );
        })}
        {edit &&
          bars.map((bar) => {
            const x = bar.axis === "x";
            return (
              <div
                key={bar.index}
                className={"bar " + (x ? "vertical" : "horizontal")}
                style={{
                  left: pct((d + bar.x) / W),
                  top: pct((d + bar.y) / H),
                  [x ? "height" : "width"]: pct(x ? bar.h / H : bar.w / W),
                }}
                onPointerDown={(e) => {
                  const extent = x ? b.w : b.h;
                  const k =
                    ref.current!.getBoundingClientRect()[
                      x ? "width" : "height"
                    ] / (x ? W : H);
                  const key = "drag:" + uid();
                  drag(
                    e,
                    (dx, dy, bypass) => {
                      const { ratio, guide } = snapDivider(
                        bar,
                        bars,
                        extent,
                        x ? dx : dy,
                        k,
                        bypass,
                      );
                      setGuides(
                        guide === undefined
                          ? undefined
                          : { [bar.axis]: guide / extent },
                      );
                      update((q) => {
                        while (q.ratios.length <= bar.index)
                          q.ratios.push(bars[q.ratios.length].r);
                        q.ratios[bar.index] = ratio;
                      }, key);
                    },
                    () => setGuides(undefined),
                  );
                }}
              />
            );
          })}
        {p.text.map((t) => (
          <span
            key={t.id}
            className={"layer " + (layer === t.id ? "picked" : "")}
            style={{
              left: pct((d + t.x * b.w) / W),
              top: pct((d + t.y * b.h) / H),
              fontFamily: t.font,
              fontSize: (t.size / 72 / W) * 100 + "cqw",
              color: t.color,
              WebkitTextStroke:
                t.effect === "outline"
                  ? ".08em " + (t.effectColor ?? palette.Black)
                  : undefined,
              paintOrder: "stroke fill",
              textShadow:
                t.effect === "shadow"
                  ? ".06em .06em .1em " + (t.effectColor ?? palette.Black)
                  : undefined,
              pointerEvents: edit ? undefined : "none",
              cursor: edit ? "move" : "default",
            }}
            onPointerDown={(e) => {
              if (!edit) return;
              choose?.(t.id);
              const bounds = ref.current!.getBoundingClientRect();
              const width = (bounds.width * b.w) / W,
                height = (bounds.height * b.h) / H;
              const key = "drag:" + uid();
              const visible = geometry({ ...b, bleed: 0 }, p).frames.slice(
                0,
                ids.length,
              );
              drag(
                e,
                (dx, dy, bypass) => {
                  const rawX = t.x + dx / width,
                    rawY = t.y + dy / height;
                  const frame = visible.find(
                    (f) =>
                      rawX * b.w >= f.x &&
                      rawX * b.w <= f.x + f.w &&
                      rawY * b.h >= f.y &&
                      rawY * b.h <= f.y + f.h,
                  );
                  const xs = bypass ? [] : [0.5],
                    ys = bypass ? [] : [0.5];
                  if (frame && !bypass) {
                    xs.push((frame.x + frame.w / 2) / b.w);
                    ys.push((frame.y + frame.h / 2) / b.h);
                  }
                  const x = snapCenter(rawX, width, xs),
                    y = snapCenter(rawY, height, ys);
                  setGuides({
                    x: xs.includes(x) ? x : undefined,
                    y: ys.includes(y) ? y : undefined,
                  });
                  update((q) => {
                    const l = q.text.find((v) => v.id === t.id)!;
                    l.x = x;
                    l.y = y;
                  }, key);
                },
                () => setGuides(undefined),
              );
            }}
          >
            {t.text}
          </span>
        ))}
        {edit && guides?.x !== undefined && (
          <div
            className="centerGuide centerX"
            style={{ left: pct((d + guides.x * b.w) / W) }}
          />
        )}
        {edit && guides?.y !== undefined && (
          <div
            className="centerGuide centerY"
            style={{ top: pct((d + guides.y * b.h) / H) }}
          />
        )}
        {!trim && d > 0 && (
          <div
            className="guide"
            style={{ inset: pct(d / H) + " " + pct(d / W) }}
          />
        )}
      </div>
    </div>
  );
}
function Colors({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {Object.entries(palette).map(([name, color]) => (
        <button
          key={color}
          title={name}
          aria-label={name}
          aria-pressed={value === color}
          style={{ backgroundColor: color }}
          onClick={() => onChange(color)}
        />
      ))}
    </div>
  );
}
function StackTitle({
  page,
  number,
  save,
}: {
  page: Page;
  number: number;
  save: (name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const fallback = "Page " + number;
  return editing ? (
    <input
      className="editTitle"
      autoFocus
      aria-label="Stack name"
      placeholder={fallback}
      defaultValue={page.name}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={(e) => {
        save(e.target.value.trim());
        setEditing(false);
      }}
    />
  ) : (
    <h3>
      <button
        className="stackTitle"
        title="Rename stack"
        onClick={() => setEditing(true)}
      >
        {page.name || fallback}
      </button>
    </h3>
  );
}
export function Editor({
  b,
  s,
  edit,
  id,
  go,
  back,
  preview,
  shortcuts,
}: {
  b: Book;
  s: string;
  edit: Edit;
  id: string;
  go: (id: string) => void;
  back: () => void;
  preview: boolean;
  shortcuts: boolean;
}) {
  const output = printable(b),
    pages = preview ? output : output.filter((p) => p.ids.length),
    index = Math.max(
      0,
      pages.findIndex((p) => p.id === id),
    ),
    p = pages[index];
  const [spread, setSpread] = useState(true),
    [trim, setTrim] = useState(true),
    [layer, choose] = useState(""),
    [photo, focus] = useState("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();
  useEffect(() => {
    if (!menu) return;
    function close() {
      setMenu(undefined);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", close);
    };
  }, [menu]);
  const pair = preview && spread,
    start = pair ? index - ((index + (b.spreads ? 0 : 1)) % 2) : index,
    previous = start - 1,
    next = start + (pair ? 2 : 1);
  function navigate(to: number) {
    const page = pages[to];
    if (!page) return;
    if (pair && b.spreads && !page.ids.length) {
      const facing = pages[to ^ 1];
      if (facing?.ids.length) return go(facing.id);
    }
    go(page.id);
  }
  const t = p?.text.find((t) => t.id === layer);
  useEffect(() => {
    if (!p || !shortcuts || menu || (!preview && t)) return;
    function key(e: KeyboardEvent) {
      if (
        (e.key !== "ArrowLeft" && e.key !== "ArrowRight") ||
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,textarea,select,[contenteditable]")) ||
        window.getSelection()?.isCollapsed === false
      )
        return;
      const to = e.key === "ArrowLeft" ? previous : next;
      if (!pages[to]) return;
      e.preventDefault();
      navigate(to);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  if (!p) return <button onClick={back}>Back to organizer</button>;
  const number = output.indexOf(p) + 1;
  const ids = live(b, p),
    count = frameCount(p, ids.length),
    active = ids.slice(0, count).includes(photo) ? photo : ids[0];
  const ratio =
    preview && trim ? b.w / b.h : (b.w + 2 * b.bleed) / (b.h + 2 * b.bleed);
  function update(fn: (q: Page) => void, key?: string) {
    edit((book) => {
      fn(book.pages.find((q) => q.id === p.id)!);
    }, key);
  }
  function effect(settings: Partial<Pick<Layer, "effect" | "effectColor">>) {
    update((q) => {
      Object.assign(
        q.text.find((l) => l.id === layer)!,
        settings,
      );
    });
  }
  function turn(photoId: string, delta: 1 | -1) {
    edit((book) => {
      rotate(book.photos[photoId], delta);
    });
    focus(photoId);
  }
  function extract(photoId: string) {
    edit((book) => {
      removeFromStack(book, p.id, photoId);
    });
  }
  function trashPhoto(photoId: string) {
    edit((book) => {
      setTrashed(book, [photoId], true);
    });
    if (ids.length === 1) {
      const neighbor = pages[index + 1] ?? pages[index - 1];
      if (neighbor) go(neighbor.id);
      else back();
    }
  }
  const warning = warnings(b, p);
  return (
    <main className="workspace">
      {menu && !preview && ids.includes(menu.id) && (
        <div
          className="photoMenu"
          role="menu"
          style={{
            left: clamp(menu.x, 4, window.innerWidth - 205),
            top: clamp(menu.y, 4, window.innerHeight - 185),
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setMenu(undefined)}
        >
          <button role="menuitem" onClick={() => turn(menu.id, -1)}>
            <RotateCcw />
            Rotate left
          </button>
          <button role="menuitem" onClick={() => turn(menu.id, 1)}>
            <RotateCw />
            Rotate right
          </button>
          {ids.length > 1 && (
            <button role="menuitem" onClick={() => extract(menu.id)}>
              <CopyMinus />
              Remove from stack
            </button>
          )}
          <button
            role="menuitem"
            className="trashPhoto"
            onClick={() => trashPhoto(menu.id)}
          >
            <Trash2 />
            Move to Trash
          </button>
        </div>
      )}
      <section className="stage">
        <div className="row nav">
          <button onClick={back}>
            <ArrowLeft />
            Pages
          </button>
          <div className="flex" />
          <button
            disabled={!pages[previous]}
            onClick={() => navigate(previous)}
          >
            <ChevronLeft />
          </button>
          <span>
            {pair && start >= 0 && pages[start + 1]
              ? start + 1 + " – " + (start + 2)
              : number}{" "}
            / {output.length}
          </span>
          <button disabled={!pages[next]} onClick={() => navigate(next)}>
            <ChevronRight />
          </button>
          <div className="flex" />
          {preview && (
            <>
              <button onClick={() => setSpread(!spread)}>
                {spread ? (
                  <>
                    <Square />
                    Single
                  </>
                ) : (
                  <>
                    <BookOpen />
                    Spread
                  </>
                )}
              </button>
              <button onClick={() => setTrim(!trim)}>
                {trim ? "Show bleed" : "Trim view"}
              </button>
            </>
          )}
        </div>
        <div className="canvas">
          <div
            className="spread"
            style={{
              width: "min(100%, " + ratio * (pair ? 2 : 1) * 100 + "cqh)",
            }}
          >
            {(pair ? [pages[start], pages[start + 1]] : [p]).map((q, i) =>
              q ? (
                <Sheet
                  key={q.id}
                  context={(id, x, y) => setMenu({ id, x, y })}
                  {...{
                    b,
                    p: q,
                    s,
                    edit: preview ? undefined : edit,
                    trim: preview && trim,
                    choose,
                    layer: preview ? "" : layer,
                    focus,
                  }}
                />
              ) : (
                <div className="flex" key={i} />
              ),
            )}
          </div>
        </div>
        <footer>
          {preview
            ? !ids.length
              ? "Blank page"
              : "Click Edit to adjust the current page"
            : "Drag to pan · Scroll to zoom · Drag the move icon to swap · Hold Option to disable snapping"}
          {warning && <strong> · {warning}</strong>}
        </footer>
      </section>
      {!preview && (
        <aside key={p.id}>
          <StackTitle
            page={p}
            number={number}
            save={(name) =>
              update((q) => {
                q.name = name;
              })
            }
          />
          <div className="stackHeading">
            <h4>Stack · {ids.length}</h4>
            {ids.length > 1 && <small>Drag to swap</small>}
          </div>
          <ol className="stackPhotos" aria-label="Stack photos">
            {ids.map((photoId, i) => {
              const path = b.photos[photoId].path;
              return (
                <li key={photoId}>
                  {i > 0 && (
                    <button
                      className="splitStack"
                      title={"Split before photo " + (i + 1)}
                      onClick={() =>
                        edit((book) => {
                          splitStack(book, p.id, photoId);
                        })
                      }
                    >
                      <Scissors />
                      Split stack
                    </button>
                  )}
                  <img
                    loading="lazy"
                    draggable
                    onDragStart={(e) =>
                      e.dataTransfer.setData("text/plain", photoId)
                    }
                    style={{
                      transform:
                        "rotate(" +
                        (b.photos[photoId].turns ?? 0) * 90 +
                        "deg)",
                    }}
                    src={src(s, photoId)}
                    alt={path}
                  />
                  <span className="photoFilename">
                    {path.split(/[\\/]/).pop()}
                  </span>
                  <div>
                    <div className="stackPosition">
                      {i < count ? "On page" : "Overflow"} · {i + 1}
                      <button
                        aria-label={"Rotate photo " + (i + 1) + " clockwise"}
                        title="Rotate clockwise"
                        onClick={() => turn(photoId, 1)}
                      >
                        <RotateCw />
                      </button>
                    </div>
                    {ids.length > 1 && (
                      <button
                        title="Move to a new page immediately after this one"
                        onClick={() => extract(photoId)}
                      >
                        <CopyMinus />
                        Remove from stack
                      </button>
                    )}
                    <button
                      className="trashPhoto"
                      onClick={() => trashPhoto(photoId)}
                    >
                      <Trash2 />
                      Trash
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
          {ids.length > 1 && (
            <>
              <label>Layout</label>
              {ids.length > 6 && (
                <div className="row">
                  {gridChoices(ids.length).map((n) => (
                    <button
                      key={n}
                      className={count === n ? "dark" : "outline"}
                      onClick={() =>
                        update((q) => {
                          q.capacity = n;
                          delete q.thirds;
                          q.layout = 0;
                          q.ratios = [];
                        })
                      }
                    >
                      {n} slots
                    </button>
                  ))}
                </div>
              )}
              {count > ids.length && (
                <small>
                  {count - ids.length} empty{" "}
                  {count - ids.length === 1 ? "slot" : "slots"}
                </small>
              )}
              <div className="row layouts">
                {layoutTitles(count).map((title, layout) => (
                  <button
                    key={layout}
                    title={title}
                    className={
                      "preset " +
                      (p.layout + (p.thirds ? 2 : 0) === layout
                        ? "selected"
                        : "")
                    }
                    onClick={() =>
                      update((q) => {
                        q.layout = layout % 2;
                        q.thirds = layout >= 2;
                        q.ratios = [];
                      })
                    }
                  >
                    <div style={{ aspectRatio: b.w / b.h }}>
                      {geometry(
                        { ...b, bleed: 0 },
                        {
                          ...p,
                          layout: layout % 2,
                          thirds: layout >= 2,
                          ratios: [],
                        },
                      ).frames.map((f, i) => (
                        <i
                          key={i}
                          className={i >= ids.length ? "emptySlot" : undefined}
                          style={{
                            left: pct(f.x / b.w),
                            top: pct(f.y / b.h),
                            width: pct(f.w / b.w),
                            height: pct(f.h / b.h),
                          }}
                        />
                      ))}
                    </div>
                  </button>
                ))}
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={p.border}
                  onChange={(e) =>
                    update((q) => {
                      q.border = e.target.checked;
                    })
                  }
                />{" "}
                Image gaps
              </label>
              {p.border && (
                <div className="row">
                  <input
                    type="range"
                    min={0}
                    max={Math.min(0.5, Math.min(b.w, b.h) / 12)}
                    step=".01"
                    value={p.gap}
                    onChange={(e) =>
                      update((q) => {
                        q.gap = +e.target.value;
                      }, "gap")
                    }
                  />
                  {p.gap}″
                </div>
              )}
            </>
          )}
          <label>Background &amp; gaps</label>
          <Colors
            label="Page background"
            value={p.background ?? palette.White}
            onChange={(background) =>
              update((q) => {
                q.background = background;
              })
            }
          />
          <button
            onClick={() =>
              edit((book) => {
                Object.assign(book.photos[active], { x: 0.5, y: 0.5, z: 1 });
              })
            }
          >
            <RotateCcw />
            Reset crop · {ids.indexOf(active) + 1}
          </button>
          <hr />
          <button
            className="outline"
            onClick={() => {
              const key = "drag:" + uid();
              update((q) => {
                q.text.push({
                  id: key,
                  text: "Your text",
                  x: 0.5,
                  y: 0.5,
                  font: fonts[1],
                  size: 24,
                  color: "#ffffff",
                });
              });
              choose(key);
            }}
          >
            <Type />
            Add text
          </button>
          {p.text.map((l) => (
            <button key={l.id} onClick={() => choose(l.id)}>
              {l.text || "Empty text"}
            </button>
          ))}
          {t && (
            <div className="textTools">
              <input
                aria-label="Text"
                value={t.text}
                onChange={(e) =>
                  update((q) => {
                    q.text.find((l) => l.id === layer)!.text = e.target.value;
                  }, "text" + layer)
                }
              />
              <select
                value={t.font}
                onChange={(e) =>
                  update((q) => {
                    q.text.find((l) => l.id === layer)!.font = e.target.value;
                  })
                }
              >
                {fonts.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <select
                aria-label="Text effect"
                value={t.effect ?? "none"}
                onChange={(e) =>
                  effect({ effect: e.target.value as Layer["effect"] })
                }
              >
                <option value="none">No effect</option>
                <option value="outline">Outline</option>
                <option value="shadow">Shadow</option>
              </select>
              {t.effect && t.effect !== "none" && (
                <Colors
                  label="Effect color"
                  value={t.effectColor ?? palette.Black}
                  onChange={(effectColor) => effect({ effectColor })}
                />
              )}
              <div className="row">
                <input
                  aria-label="Text size"
                  type="number"
                  min={1}
                  max={500}
                  value={t.size}
                  onChange={(e) =>
                    update((q) => {
                      q.text.find((l) => l.id === layer)!.size = clamp(
                        +e.target.value,
                        1,
                        500,
                      );
                    }, "size")
                  }
                />
                <input
                  type="color"
                  value={t.color}
                  onChange={(e) =>
                    update((q) => {
                      q.text.find((l) => l.id === layer)!.color =
                        e.target.value;
                    }, "color")
                  }
                />
                <button
                  onClick={() => {
                    update((q) => {
                      q.text = q.text.filter((l) => l.id !== layer);
                    });
                    choose("");
                  }}
                >
                  <Trash2 />
                </button>
              </div>
            </div>
          )}
        </aside>
      )}
    </main>
  );
}

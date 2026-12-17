import { useState, useRef, type PointerEvent } from "react";
import {
  Move,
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
};
function swap(edit: Edit, page: string, first: string, second: string) {
  edit((b) => {
    const ids = b.pages.find((p) => p.id === page)!.ids,
      a = ids.indexOf(first),
      z = ids.indexOf(second);
    if (a >= 0 && z >= 0) [ids[a], ids[z]] = [ids[z], ids[a]];
  });
}
function drag(e: PointerEvent, fn: (dx: number, dy: number) => void) {
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX,
    startY = e.clientY;
  function move(m: globalThis.PointerEvent) {
    fn(m.clientX - startX, m.clientY - startY);
  }
  function stop() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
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
}: Props) {
  const { frames, bars } = geometry(b, p),
    ids = live(b, p),
    d = b.bleed,
    W = b.w + 2 * d,
    H = b.h + 2 * d;
  const ref = useRef<HTMLDivElement>(null);
  const scale = () => ref.current!.clientWidth / W;
  function update(fn: (p: Page) => void, key: string) {
    edit?.((book) => {
      fn(book.pages.find((q) => q.id === p.id)!);
    }, key);
  }
  return (
    <div className="paper" style={{ aspectRatio: trim ? b.w / b.h : W / H }}>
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
        {frames.map((f, i) => {
          const id = ids[i],
            a = b.photos[id],
            c = crop(a, f);
          function change(fn: (a: Photo) => void, key: string) {
            edit?.((book) => {
              fn(book.photos[id]);
            }, key);
          }
          return (
            <div
              key={id}
              className="frame"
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
                if (!edit) return;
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
                  width: pct(c.w / f.w),
                  height: pct(c.h / f.h),
                  left: pct(c.x / f.w),
                  top: pct(c.y / f.h),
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
                  const k = scale(),
                    key = "drag:" + uid();
                  drag(e, (dx, dy) =>
                    update((q) => {
                      while (q.ratios.length <= bar.index)
                        q.ratios.push(bars[q.ratios.length].r);
                      q.ratios[bar.index] = clamp(
                        bar.r + (x ? dx : dy) / k / (x ? bar.w : bar.h),
                        0.2,
                        0.8,
                      );
                    }, key),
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
              cursor: edit ? "move" : "default",
            }}
            onPointerDown={(e) => {
              if (!edit) return;
              choose?.(t.id);
              const k = scale(),
                key = "drag:" + uid();
              drag(e, (dx, dy) =>
                update((q) => {
                  const l = q.text.find((v) => v.id === t.id)!;
                  l.x = clamp(t.x + dx / k / b.w);
                  l.y = clamp(t.y + dy / k / b.h);
                }, key),
              );
            }}
          >
            {t.text}
          </span>
        ))}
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
export function Editor({
  b,
  s,
  edit,
  id,
  go,
  back,
  preview,
}: {
  b: Book;
  s: string;
  edit: Edit;
  id: string;
  go: (id: string) => void;
  back: () => void;
  preview: boolean;
}) {
  const pages = printable(b),
    index = Math.max(
      0,
      pages.findIndex((p) => p.id === id),
    ),
    p = pages[index];
  const [spread, setSpread] = useState(true),
    [trim, setTrim] = useState(true),
    [layer, choose] = useState(""),
    [photo, focus] = useState("");
  if (!p) return <button onClick={back}>Back to organizer</button>;
  const ids = live(b, p),
    active = ids.slice(0, 6).includes(photo) ? photo : ids[0];
  const pair = preview && spread,
    start = pair ? index - (index % 2 ? 0 : 1) : index;
  const t = p.text.find((t) => t.id === layer);
  const ratio =
    preview && trim ? b.w / b.h : (b.w + 2 * b.bleed) / (b.h + 2 * b.bleed);
  function update(fn: (q: Page) => void, key?: string) {
    edit((book) => {
      fn(book.pages.find((q) => q.id === p.id)!);
    }, key);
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
      <section className="stage">
        <div className="row nav">
          <button onClick={back}>
            <ArrowLeft />
            Pages
          </button>
          <div className="flex" />
          <button
            disabled={start <= 0}
            onClick={() => go(pages[Math.max(0, start - 1)].id)}
          >
            <ChevronLeft />
          </button>
          <span>
            {pair && start > 0 && pages[start + 1]
              ? start + 1 + " – " + (start + 2)
              : index + 1}{" "}
            / {pages.length}
          </span>
          <button
            disabled={!pages[start + (pair ? 2 : 1)]}
            onClick={() => go(pages[start + (pair ? 2 : 1)].id)}
          >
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
            ? "Click Edit to adjust the current page"
            : "Drag to pan · Scroll to zoom · Drag the move icon to swap"}
          {warning && <strong> · {warning}</strong>}
        </footer>
      </section>
      {!preview && (
        <aside>
          <h3>{p.name || "Page " + (index + 1)}</h3>
          <div className="stackHeading">
            <h4>Stack · {ids.length}</h4>
            {ids.length > 1 && <small>Drag to swap</small>}
          </div>
          <ol className="stackPhotos" key={p.id} aria-label="Stack photos">
            {ids.map((photoId, i) => {
              const path = b.photos[photoId].path;
              return (
                <li key={photoId}>
                  <img
                    loading="lazy"
                    draggable
                    onDragStart={(e) =>
                      e.dataTransfer.setData("text/plain", photoId)
                    }
                    src={src(s, photoId)}
                    alt={path}
                    title={path}
                  />
                  <div>
                    <div className="stackPosition">
                      {i < 6 ? "On page" : "Overflow"} · {i + 1}
                    </div>
                    {ids.length > 1 && (
                      <button
                        title="Move to a new page immediately after this one"
                        onClick={() =>
                          edit((book) => {
                            removeFromStack(book, p.id, photoId);
                          })
                        }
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
              <div className="row">
                {[0, 1].map((layout) => (
                  <button
                    key={layout}
                    className={
                      "preset " + (p.layout === layout ? "selected" : "")
                    }
                    onClick={() =>
                      update((q) => {
                        q.layout = layout;
                        q.ratios = [];
                      })
                    }
                  >
                    <div style={{ aspectRatio: b.w / b.h }}>
                      {geometry(
                        { ...b, bleed: 0 },
                        { ...p, layout, ratios: [] },
                      ).frames.map((f, i) => (
                        <i
                          key={i}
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

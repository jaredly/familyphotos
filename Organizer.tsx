import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import {
  GripHorizontal,
  Check,
  Layers,
  Trash2,
  Grid2x2,
  Undo2,
  X,
  Images,
  ArrowDownWideNarrow,
} from "lucide-react";
import {
  frameCount,
  hasEdits,
  spreadSlots,
  reflowSpreads,
  moveSpread,
  live,
  move,
  setTrashed,
  sortStack,
  type Book,
  type Page,
} from "./model";
import { Sheet } from "./Editor";
import { PhotoPeek } from "./PhotoPeek";
import { src } from "./client";
import type { Edit } from "./history";
import type { Grades } from "./analysis";
const compactSize = 84;
function PageName({
  page,
  number,
  edit,
}: {
  page: Page;
  number: number;
  edit: Edit;
}) {
  const [editing, setEditing] = useState(false);
  const placeholder = "Page " + number;
  return (
    <div className="caption">
      {editing ? (
        <input
          autoFocus
          aria-label="Stack name"
          placeholder={placeholder}
          defaultValue={page.name}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === "Escape" || e.key === "Enter") {
              e.stopPropagation();
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim();
            if (name !== page.name)
              edit((book) => {
                book.pages.find((p) => p.id === page.id)!.name = name;
              });
            setEditing(false);
          }}
        />
      ) : (
        <button
          title={page.name || placeholder}
          className={page.name ? "" : "unnamed"}
          onClick={() => setEditing(true)}
        >
          <span>{page.name || placeholder}</span>
        </button>
      )}
    </div>
  );
}
// Keep only the visible rows and a small overscan mounted. Keep a dragged
// tile mounted until dragend, even when scrolling across the whole book.
function Grid<T>({
  items,
  size,
  render,
  footerHeight = 0,
  spreadRatio,
}: {
  footerHeight?: number;
  spreadRatio?: number;
  items: T[];
  size: number;
  render: (item: T) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({
    width: 0,
    height: 0,
    offset: 0,
    snapX: 0,
    snapY: 0,
  });
  const [dragging, setDragging] = useState(-1);
  const [focused, setFocused] = useState(-1);
  useLayoutEffect(() => {
    const grid = ref.current!,
      main = grid.closest("main")!;
    function measure() {
      const rect = grid.getBoundingClientRect();
      // Align adjoining clip edges even when the organizer padding is fractional.
      const top = rect.top + main.scrollTop;
      setView({
        snapX: Math.round(rect.left) - rect.left,
        snapY: Math.round(top) - top,
        width: grid.clientWidth,
        height: main.clientHeight,
        offset: main.getBoundingClientRect().top - rect.top,
      });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    observer.observe(grid);
    main.addEventListener("scroll", measure);
    measure();
    return () => {
      observer.disconnect();
      main.removeEventListener("scroll", measure);
    };
  }, [items.length, size]);
  const compact = !spreadRatio && size === compactSize;
  const gap = spreadRatio ? 20 : compact ? 0 : 9;
  // Keep the original thumbnail sizes through the default slider position.
  const minWidth =
    size <= 170
      ? size
      : 170 + ((size - 170) / 130) * Math.max(0, (view.width - gap) / 2 - 170);
  const cols = spreadRatio
    ? Math.max(1, Math.floor((view.width + gap) / (2 * minWidth + gap)))
    : Math.max(2, Math.floor((view.width + gap) / (minWidth + gap)));
  const columnWidth = Math.max(1, (view.width + gap) / cols);
  const step = compact ? Math.floor(columnWidth) : columnWidth;
  const inset = compact ? Math.floor((view.width - step * cols) / 2) : 0;
  const row =
    (spreadRatio ? (step - gap) / spreadRatio + gap : step) + footerHeight;
  const first = Math.floor(view.offset / row) - 2,
    last = Math.ceil((view.offset + view.height) / row) + 2;
  return (
    <div
      ref={ref}
      className={compact ? "grid compact" : "grid"}
      style={{
        position: "relative",
        display: "block",
        height: Math.ceil(items.length / cols) * row,
      }}
    >
      {items.map((item, i) => {
        const y = Math.floor(i / cols);
        if ((y < first || y > last) && i !== dragging && i !== focused)
          return null;
        return (
          <div
            key={i}
            onFocusCapture={() => setFocused(i)}
            onBlurCapture={() => setFocused(-1)}
            onDragStartCapture={() => setDragging(i)}
            onDragEndCapture={() => setDragging(-1)}
            style={{
              position: "absolute",
              top: y * row + (compact ? view.snapY : 0),
              left: inset + (i % cols) * step + (compact ? view.snapX : 0),
              width: Math.max(0, step - gap),
            }}
          >
            {render(item)}
          </div>
        );
      })}
    </div>
  );
}
function Spreads({
  b,
  s,
  size,
  edit,
  open,
}: {
  b: Book;
  s: string;
  size: number;
  edit: Edit;
  open: (id: string) => void;
}) {
  const slots = spreadSlots(b);
  const count = slots.length / 2;
  const drag = useRef<{ from: number; whole: boolean } | null>(null);
  const [target, setTarget] = useState(-1);
  function clear() {
    drag.current = null;
    setTarget(-1);
  }
  function source(from: number, whole: boolean) {
    return {
      draggable: true,
      onDragStart(e: DragEvent) {
        drag.current = { from, whole };
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(from));
      },
      onDragEnd: clear,
    };
  }
  function zone(index: number, whole: boolean) {
    return {
      onDragOver(e: DragEvent<HTMLElement>) {
        if (drag.current?.whole !== whole) return;
        e.preventDefault();
        e.stopPropagation();
        setTarget(index);
        const main = e.currentTarget.closest("main");
        if (main && e.clientY > window.innerHeight - 60) main.scrollTop += 14;
        else if (main && e.clientY < 165) main.scrollTop -= 14;
      },
      onDragLeave(e: DragEvent) {
        if (
          drag.current?.whole === whole &&
          !e.currentTarget.contains(e.relatedTarget as Node)
        )
          setTarget(-1);
      },
      onDrop(e: DragEvent) {
        if (drag.current?.whole !== whole) return;
        e.preventDefault();
        e.stopPropagation();
        const { from } = drag.current;
        clear();
        edit((book) => moveSpread(book, from, index, whole));
      },
      "data-over":
        (target === index && drag.current?.whole === whole) || undefined,
    };
  }
  return (
    <Grid
      size={size}
      spreadRatio={(2 * b.w) / b.h}
      footerHeight={32}
      items={Array.from({ length: count + 1 }, (_, i) => i)}
      render={(i) => (
        <section className="pairCard" {...zone(i, true)}>
          <div className="pairSides" style={{ aspectRatio: (2 * b.w) / b.h }}>
            {[2 * i, 2 * i + 1].map((index) => {
              const p = slots[index];
              return (
                <div
                  key={index}
                  className={"pairSide" + (p ? "" : " vacant")}
                  {...zone(index, false)}
                  {...(p ? source(index, false) : {})}
                  data-page={p?.id}
                  data-photo={p && live(b, p)[0]}
                  onClick={() => p && open(p.id)}
                  title={
                    p
                      ? p.name || "Page " + (index + 1)
                      : i === count
                        ? "Drop to create a spread"
                        : "Blank page"
                  }
                >
                  {p ? (
                    <Sheet
                      b={b}
                      p={p}
                      s={s}
                      trim
                      imageSize={size > 185 ? 1600 : 360}
                    />
                  ) : i === count ? (
                    "+"
                  ) : (
                    "Blank"
                  )}
                </div>
              );
            })}
          </div>
          {i === count ? (
            <small>New spread</small>
          ) : (
            <button
              className="pairGrip"
              title="Drag to reorder spread"
              {...source(i, true)}
            >
              <GripHorizontal /> {i * 2 + 1} – {i * 2 + 2}
            </button>
          )}
        </section>
      )}
    />
  );
}
export function Organizer({
  b,
  s,
  edit,
  open,
  trash,
  setTrash,
  active,
  shortcuts,
  grades,
}: {
  active: boolean;
  shortcuts: boolean;
  b: Book;
  s: string;
  edit: Edit;
  open: (id: string) => void;
  trash: boolean;
  setTrash: (v: boolean) => void;
  grades: Grades["photos"];
}) {
  const [expanded, expand] = useState(""),
    [selected, select] = useState<string[]>([]),
    [size, resize] = useState(170);
  const [peek, setPeek] = useState<{ page?: Page; photo?: string }>();
  const main = useRef<HTMLElement>(null);
  const returnOffset = useRef(0);
  useLayoutEffect(() => {
    const el = main.current!;
    if (active) el.scrollTop = returnOffset.current;
    else returnOffset.current = el.scrollTop;
  }, [active]);
  const anchor = useRef<string[]>([]),
    drag = useRef<string[]>([]),
    target = useRef<HTMLElement | null>(null);
  const order = b.pages.flatMap((p) => live(b, p)),
    chosen = order.filter((id) => selected.includes(id)),
    removed = b.pages.flatMap((p) => p.ids.filter((id) => b.photos[id].trash));
  const pages = b.pages.filter((p) => live(b, p).length);
  const [showSpreads, setShowSpreads] = useState(!!b.spreads);
  const spreads = !trash && showSpreads && b.spreads;
  const slots = spreadSlots(b);
  const numbers = new Map(slots.map((p, i) => [p?.id, i + 1]));
  function mark(ids: string[], restore = false) {
    edit((book) => {
      setTrashed(book, ids, !restore);
    });
    select([]);
  }
  function toggle(ids: string[], shift: boolean) {
    if (shift && anchor.current.some((id) => order.includes(id))) {
      const ends = [...anchor.current, ...ids]
        .map((id) => order.indexOf(id))
        .filter((i) => i >= 0);
      const a = Math.min(...ends),
        z = Math.max(...ends);
      select([...new Set([...chosen, ...order.slice(a, z + 1)])]);
    } else {
      anchor.current = ids;
      select(
        ids.every((id) => chosen.includes(id))
          ? chosen.filter((id) => !ids.includes(id))
          : [...new Set([...chosen, ...ids])],
      );
    }
  }
  function expandPage(p: Page) {
    anchor.current = live(b, p);
    expand(expanded === p.id ? "" : p.id);
  }
  useEffect(() => {
    if (!active || !shortcuts) {
      setPeek(undefined);
      return;
    }
    function down(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      if (
        e.repeat ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        !["x", "v", "backspace", "escape"].includes(key) ||
        drag.current.length
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest(
          "input:not([type=range]),textarea,select,[contenteditable]",
        )
      )
        return;
      if (key === "escape") {
        select([]);
        anchor.current = [];
        close();
        return;
      }
      const tile =
        main.current?.querySelector<HTMLElement>("[data-photo]:hover");
      if (!tile) return;
      const photo = tile.dataset.photo!;
      const page = pages.find((p) => p.id === tile.dataset.page);
      if (key === "v") setPeek(page ? { page } : { photo });
      else if (!trash && !peek && !spreads) {
        e.preventDefault();
        if (key === "x") toggle(page ? live(b, page) : [photo], false);
        else mark([photo]);
      }
    }
    function close() {
      setPeek(undefined);
    }
    function up(e: KeyboardEvent) {
      if (e.key.toLowerCase() === "v") close();
    }
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", close);
    document.addEventListener("visibilitychange", close);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", close);
      document.removeEventListener("visibilitychange", close);
    };
  });
  function clear() {
    if (target.current) delete target.current.dataset.drop;
    target.current = null;
  }
  function zone(p?: Page, id?: string, end = false) {
    const ids = p ? (id ? [id] : live(b, p)) : [];
    function mode(e: DragEvent) {
      const rect = e.currentTarget.getBoundingClientRect(),
        x = (e.clientX - rect.left) / rect.width;
      return end ? "before" : x < 0.24 ? "before" : x > 0.76 ? "after" : "onto";
    }
    return {
      draggable: !end,
      onDragStart(e: DragEvent) {
        e.stopPropagation();
        drag.current = ids.every((i) => chosen.includes(i)) ? chosen : ids;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", drag.current.join(","));
      },
      onDragEnd() {
        clear();
        drag.current = [];
      },
      onDragLeave(e: DragEvent) {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) clear();
      },
      onDragOver(e: DragEvent<HTMLElement>) {
        if (!drag.current.length) return;
        e.preventDefault();
        e.stopPropagation();
        clear();
        target.current = e.currentTarget;
        e.currentTarget.dataset.drop = mode(e);
        const main = e.currentTarget.closest("main");
        if (main && e.clientY > window.innerHeight - 60) main.scrollTop += 14;
        else if (main && e.clientY < 125) main.scrollTop -= 14;
      },
      onDrop(e: DragEvent) {
        e.preventDefault();
        e.stopPropagation();
        clear();
        const moving = drag.current;
        drag.current = [];
        if (!moving.length) return;
        const side = mode(e);
        if (
          !end &&
          ids.some((i) => moving.includes(i)) &&
          (side === "onto" || id || ids.every((i) => moving.includes(i)))
        )
          return;
        const dest = id || side === "onto" ? p?.id : undefined;
        const at =
          end || side === "onto"
            ? undefined
            : id
              ? side === "before"
                ? id
                : p!.ids[p!.ids.indexOf(id) + 1]
              : side === "before"
                ? p?.id
                : b.pages[b.pages.indexOf(p!) + 1]?.id;
        const absorbed = pages.filter(
          (q) =>
            q.id !== dest &&
            live(b, q).every((i) => moving.includes(i)) &&
            hasEdits(q),
        );
        if (
          absorbed.length &&
          (dest || moving.length !== live(b, absorbed[0]).length) &&
          !confirm(
            "This replaces page edits on " +
              absorbed
                .map((q) => q.name || "page " + (pages.indexOf(q) + 1))
                .join(", ") +
              ". Continue?",
          )
        )
          return;
        edit((book) => {
          move(book, moving, dest, at);
        });
        select([]);
      },
    };
  }
  function tile(p: Page, id?: string) {
    const ids = id ? [id] : live(b, p),
      first = ids[0],
      a = b.photos[first],
      checked = ids.every((i) => chosen.includes(i));
    return (
      <div
        key={id || p.id}
        data-photo={first}
        data-page={id ? undefined : p.id}
        className={
          "tile " +
          (checked ? "checked " : "") +
          (expanded === p.id && !id ? "active" : "")
        }
        {...zone(p, id)}
      >
        <div
          className="cover"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || id)
              toggle(ids, e.shiftKey);
            else {
              anchor.current = ids;
              open(p.id);
            }
          }}
        >
          {id ? (
            <img
              loading="lazy"
              draggable={false}
              src={src(s, first)}
              alt={a.path}
              style={{ transform: "rotate(" + (a.turns ?? 0) * 90 + "deg)" }}
            />
          ) : (
            <div
              className="miniature"
              style={{ width: Math.min(1, b.w / b.h) * 100 + "%" }}
            >
              <Sheet
                b={b}
                p={p}
                s={s}
                trim
                imageSize={size > 185 ? 1600 : 360}
              />
            </div>
          )}
          <button
            className="check"
            aria-label="Select"
            onClick={(e) => {
              e.stopPropagation();
              toggle(ids, e.shiftKey);
            }}
          >
            {checked && <Check />}
          </button>
          {id && grades[id]?.score !== undefined && (
            <span
              className="grade"
              title={["Photo quality", ...grades[id].problems].join(" · ")}
            >
              {grades[id].score}
            </span>
          )}
          <button
            className="remove"
            title="Trash photo"
            onClick={(e) => {
              e.stopPropagation();
              mark([first]);
            }}
          >
            <Trash2 />
          </button>
          {!id && (
            <button
              className={"count" + (ids.length === 1 ? " single" : "")}
              aria-expanded={expanded === p.id}
              title="Stack contents"
              onClick={(e) => {
                e.stopPropagation();
                expandPage(p);
              }}
            >
              <Layers />
              {ids.length}
              {ids.length > frameCount(p, ids.length) && size >= 210
                ? " · +" + (ids.length - frameCount(p, ids.length)) + " extra"
                : ""}
            </button>
          )}
        </div>
        {!id && size !== compactSize && (
          <PageName page={p} number={numbers.get(p.id)!} edit={edit} />
        )}
      </div>
    );
  }
  const current = pages.find((p) => p.id === expanded);
  return (
    <main
      ref={main}
      inert={!active}
      className={active ? "organizer" : "organizer parked"}
    >
      {peek?.page ? (
        <div className="overlay peek" role="dialog" aria-label="Quick preview">
          <div style={{ width: "min(100vw, " + (100 * b.w) / b.h + "dvh)" }}>
            <Sheet b={b} p={peek.page} s={s} trim />
          </div>
        </div>
      ) : (
        peek?.photo && <PhotoPeek b={b} s={s} id={peek.photo} />
      )}
      <section className="tools">
        <div>
          {trash ? (
            <h2>Trash</h2>
          ) : (
            <div className="tabs">
              <button
                className={!spreads ? "selected" : ""}
                onClick={() => setShowSpreads(false)}
              >
                Pages
              </button>
              <button
                className={spreads ? "selected" : ""}
                disabled={!pages.length && !b.spreads}
                onClick={() => {
                  select([]);
                  expand("");
                  if (!b.spreads) edit((book) => reflowSpreads(book));
                  setShowSpreads(true);
                }}
              >
                Spreads
              </button>
            </div>
          )}
          <small>
            {trash
              ? removed.length + " photos"
              : spreads
                ? slots.length / 2 +
                  " spreads · " +
                  (slots.length - pages.length) +
                  " blank"
                : pages.length + " pages · " + order.length + " photos"}
          </small>
        </div>
        <div className="flex" />
        {chosen.length > 0 && !trash && (
          <>
            <button onClick={() => select([])}>
              {chosen.length} selected
              <X />
            </button>
            <button onClick={() => mark(chosen)}>
              <Trash2 />
              Trash
            </button>
          </>
        )}
        {spreads && (
          <label className="row">
            Start on
            <select
              aria-label="Start on"
              value={spreads.firstRight ? "right" : "left"}
              onChange={(e) => {
                const right = e.target.value === "right";
                edit((book) => reflowSpreads(book, right));
              }}
              title="Reflow all spreads starting on this side"
            >
              <option value="right">Right</option>
              <option value="left">Left</option>
            </select>
          </label>
        )}
        <Images />
        <input
          aria-label="Thumbnail size"
          type="range"
          min={trash ? 110 : 100}
          step={10}
          max="300"
          value={Math.max(trash ? 110 : 100, size)}
          onChange={(e) =>
            resize(+e.target.value === 100 ? compactSize : +e.target.value)
          }
        />
        {!trash && (
          <button
            disabled={
              !spreads && !removed.some((i) => b.photos[i].trash === "hole")
            }
            onClick={() =>
              edit((book) => {
                if (spreads) return reflowSpreads(book);
                for (const a of Object.values(book.photos))
                  if (a.trash) a.trash = "hidden";
              })
            }
          >
            <Grid2x2 />
            Reflow
          </button>
        )}
        <button
          className="outline"
          onClick={() => {
            select([]);
            setTrash(!trash);
          }}
        >
          {trash ? (
            "Back to pages"
          ) : (
            <>
              <Trash2 />
              Trash ({removed.length})
            </>
          )}
        </button>
      </section>
      {current && !trash && !spreads && (
        <section className="expanded">
          <div className="row">
            <Layers />
            <input
              placeholder="Name this stack"
              value={current.name}
              onChange={(e) =>
                edit((book) => {
                  book.pages.find((p) => p.id === expanded)!.name =
                    e.target.value;
                }, "name" + expanded)
              }
            />
            <small>Drag to reorder or pull a photo out</small>
            <div className="flex" />
            {live(b, current).filter((id) => grades[id]?.score !== undefined)
              .length > 1 && (
              <button
                title="Put the photos with the highest quality score first"
                onClick={() =>
                  edit((book) =>
                    sortStack(book, expanded, (id) => grades[id]?.score ?? -1),
                  )
                }
              >
                <ArrowDownWideNarrow />
                Best first
              </button>
            )}
            <button className="dark" onClick={() => open(expanded)}>
              Edit page
            </button>
            <button onClick={() => expand("")}>
              <X />
            </button>
          </div>
          <div className="strip">
            {current.ids.map((id) =>
              b.photos[id].trash
                ? b.photos[id].trash === "hole" && (
                    <div className="hole" key={id} />
                  )
                : tile(current, id),
            )}
          </div>
        </section>
      )}
      {trash ? (
        <Grid
          footerHeight={38}
          size={Math.max(110, size)}
          items={b.pages.flatMap((p) =>
            p.ids.filter((id) => b.photos[id].trash).map((id) => ({ id, p })),
          )}
          render={({ id, p }) => (
            <div className="tile" data-photo={id}>
              <div className="cover">
                <img
                  loading="lazy"
                  src={src(s, id)}
                  style={{
                    transform:
                      "rotate(" + (b.photos[id].turns ?? 0) * 90 + "deg)",
                  }}
                  alt={b.photos[id].path}
                />
              </div>
              <button onClick={() => mark([id], true)}>
                <Undo2 />
                Restore {p.name}
              </button>
            </div>
          )}
        />
      ) : spreads ? (
        <Spreads {...{ b, s, size, edit, open }} />
      ) : (
        <Grid
          key="pages"
          size={size}
          items={[
            ...b.pages.filter(
              (p) =>
                numbers.has(p.id) ||
                p.ids.some((id) => b.photos[id].trash === "hole"),
            ),
            null,
          ]}
          render={(p) =>
            !p ? (
              <div className="hole" {...zone(undefined, undefined, true)}>
                Drop at end
              </div>
            ) : numbers.has(p.id) ? (
              tile(p)
            ) : (
              <div className="hole" />
            )
          }
        />
      )}
      {!trash && !pages.length && (
        <p>No active photos. Check Trash or rescan the folder in Settings.</p>
      )}
      {trash && !removed.length && <p>Trash is empty.</p>}
    </main>
  );
}

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Check, Layers, Merge, Sparkles, Trash2, Users, X } from "lucide-react";
import { api, src } from "./client";
import { hasEdits, live, setTrashed, type Book } from "./model";
import { PhotoPeek } from "./PhotoPeek";
import { Lightbox } from "./Lightbox";
import { LowQuality } from "./LowQuality";
import {
  stackPhotos,
  unstacked,
  type Kind,
  type Person,
  type Suggestion,
} from "./suggest";
import type { Edit } from "./history";
import type { Grades, Result, Status, Step } from "./analysis";
const kinds: [Kind | "" | "low", string][] = [
  ["", "All"],
  ["moment", "Moments"],
  ["theme", "Themes"],
  ["people", "People"],
  ["place", "Places"],
  ["low", "Low quality"],
];
const jobs: Record<Step, [string, string]> = {
  vision: ["Moments and places", "Comparing photos"],
  faces: ["People", "Finding faces"],
  grades: ["Photo quality", "Grading photos"],
  labels: ["Themes and titles", "Describing photos"],
};
const face = (s: string, key: string) =>
  "/face?s=" + s + "&id=" + encodeURIComponent(key);
// One shared array, so unchanged cards are not redrawn.
const none: string[] = [];
type Actions = {
  accept: (ids: string[], name: string) => void;
  dismiss: (item: Suggestion) => void;
  trash: (id: string, on?: boolean) => void;
  toggleSkip: (item: Suggestion, id: string) => void;
  view: (v: {
    item: Suggestion;
    ids: string[];
    start: string;
    title: string;
  }) => void;
};
type CardProps = {
  b: Book;
  s: string;
  item: Suggestion;
  ids: string[];
  title: string;
  skip: string[];
  // A ref, so the latest actions are used without redrawing every card.
  act: RefObject<Actions>;
};
// A large album has hundreds of cards. Redraw only those that look different.
const sameCard = (a: CardProps, z: CardProps) =>
  a.s === z.s &&
  a.item === z.item &&
  a.title === z.title &&
  a.skip === z.skip &&
  a.ids.length === z.ids.length &&
  a.ids.every((id, i) => id === z.ids[i] && a.b.photos[id] === z.b.photos[id]);
const Card = memo(function Card({
  b,
  s,
  item,
  ids,
  title,
  skip,
  act,
}: CardProps) {
  const [typed, type] = useState<string>();
  const chosen = ids.filter((id) => !skip.includes(id));
  return (
    <section className="suggestion">
      <input
        aria-label="Stack name"
        title={typed ?? title}
        value={typed ?? title}
        onChange={(e) => type(e.target.value)}
      />
      <small>{item.reason}</small>
      <div className="picks">
        {ids.map((id) => {
          const on = !skip.includes(id);
          return (
            <div
              className={"pick" + (on ? " in" : "")}
              key={id}
              data-photo={id}
            >
              <button
                title="View photo"
                onClick={() =>
                  act.current.view({
                    item,
                    ids,
                    start: id,
                    title: typed ?? title,
                  })
                }
              >
                <img
                  loading="lazy"
                  src={src(s, id)}
                  alt={b.photos[id].path}
                  style={{
                    transform:
                      "rotate(" + (b.photos[id].turns ?? 0) * 90 + "deg)",
                  }}
                />
              </button>
              <button
                className="pickCheck"
                role="checkbox"
                aria-checked={on}
                aria-label={`Include ${b.photos[id].path}`}
                title={on ? "Leave out" : "Include"}
                onClick={() => act.current.toggleSkip(item, id)}
              >
                {on && <Check />}
              </button>
              <button
                className="pickTrash"
                title="Trash photo"
                aria-label={`Trash ${b.photos[id].path}`}
                onClick={() => act.current.trash(id)}
              >
                <Trash2 />
              </button>
            </div>
          );
        })}
      </div>
      <div className="row">
        <button
          className="dark"
          disabled={chosen.length < 2}
          onClick={() => act.current.accept(chosen, (typed ?? title).trim())}
        >
          <Layers />
          Stack {chosen.length} photos
        </button>
        <button onClick={() => act.current.dismiss(item)}>
          <X />
          Dismiss
        </button>
      </div>
    </section>
  );
}, sameCard);
function People({
  s,
  people,
  change,
}: {
  s: string;
  people: Person[];
  change: (data: object) => Promise<void>;
}) {
  const [opened, open] = useState(""),
    // People picked for merging. Undefined when not merging.
    [picked, pick] = useState<string[]>(),
    [busy, setBusy] = useState(false);
  // Regrouping a large album takes a few seconds.
  async function save(data: object) {
    setBusy(true);
    await change(data);
    setBusy(false);
  }
  const current = people.find((p) => p.id === opened);
  const label = (p: Person) => p.name || "Person " + (people.indexOf(p) + 1);
  // The biggest named group gives the merged person their name.
  const joining = people.filter((p) => picked?.includes(p.id)),
    name = joining.find((p) => p.name)?.name ?? "";
  return (
    <section className="people">
      <div className="row">
        {picked ? (
          <>
            <small>Select every group that shows the same person.</small>
            <div className="flex" />
            <button onClick={() => pick(undefined)}>Cancel</button>
            <button
              className="primary"
              disabled={joining.length < 2}
              onClick={() => {
                pick(undefined);
                void save({
                  op: "person",
                  name,
                  faces: joining.flatMap((p) => p.faces),
                  replaces: joining.map((p) => p.id),
                });
              }}
            >
              <Merge />
              Merge {joining.length} groups{name && " as " + name}
            </button>
          </>
        ) : (
          <>
            <small role="status">
              {busy
                ? "Updating groups…"
                : "Click a face to see everyone in that group."}
            </small>
            <div className="flex" />
            <button
              className="outline"
              disabled={busy || people.length < 2}
              onClick={() => {
                open("");
                pick([]);
              }}
            >
              <Merge />
              Merge people
            </button>
          </>
        )}
      </div>
      <div className={"strip" + (picked ? " merging" : "")}>
        {people.map((p) => (
          <div
            key={p.id}
            className={
              "person" +
              (p === current || picked?.includes(p.id) ? " active" : "")
            }
          >
            <button
              title={picked ? "Select " + label(p) : "Show faces"}
              aria-expanded={picked ? undefined : p === current}
              aria-pressed={picked && picked.includes(p.id)}
              onClick={() => {
                if (!picked) open(p === current ? "" : p.id);
                else if (picked.includes(p.id))
                  pick(picked.filter((id) => id !== p.id));
                else pick([...picked, p.id]);
              }}
            >
              <img loading="lazy" src={face(s, p.faces[0])} alt={label(p)} />
            </button>
            <input
              aria-label="Person's name"
              placeholder="Add a name"
              disabled={!!picked}
              defaultValue={p.name}
              key={p.name}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name !== p.name)
                  void save({
                    op: "person",
                    name,
                    faces: p.faces,
                    replaces: [p.id],
                  });
              }}
            />
            <small>{p.faces.length} faces</small>
          </div>
        ))}
      </div>
      {current && (
        <>
          <div className="row">
            <strong>{label(current)}</strong>
            <small>Click a face that is someone else to remove it.</small>
          </div>
          <div className="faces">
            {current.faces.map((key) => (
              <button
                key={key}
                title={"Not " + label(current)}
                onClick={() =>
                  void save({ op: "exclude", person: current, face: key })
                }
              >
                <img loading="lazy" src={face(s, key)} alt="" />
                <X />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
export function Auto({
  b,
  s,
  edit,
  flush,
  shortcuts,
  grades,
  loadGrades,
}: {
  b: Book;
  s: string;
  edit: Edit;
  flush: () => Promise<void>;
  shortcuts: boolean;
  grades: Grades;
  loadGrades: () => Promise<void>;
}) {
  const [status, setStatus] = useState<Status>(),
    [result, setResult] = useState<Result>(),
    [kind, setKind] = useState<Kind | "" | "low">(""),
    [wanted, want] = useState<Step[]>(["vision", "faces", "grades", "labels"]),
    [titles, setTitles] = useState<Record<string, string>>({}),
    [hidden, hide] = useState<string[]>([]),
    [error, fail] = useState("");
  // Photos the user left out of each suggestion. Everything starts included.
  const [skips, setSkips] = useState<Record<string, string[]>>({}),
    [viewing, view] = useState<Parameters<Actions["view"]>[0]>();
  const skipOf = (item: Suggestion) => skips[item.id] ?? none;
  function toggleSkip(item: Suggestion, id: string) {
    const skip = skipOf(item);
    setSkips({
      ...skips,
      [item.id]: skip.includes(id)
        ? skip.filter((v) => v !== id)
        : [...skip, id],
    });
  }
  const [peek, setPeek] = useState<string>();
  const grid = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!shortcuts || viewing) {
      setPeek(undefined);
      return;
    }
    function down(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      if (key === "escape") close();
      if (key !== "v" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest("input,textarea,select,[contenteditable]")
      )
        return;
      const tile =
        grid.current?.querySelector<HTMLElement>("[data-photo]:hover");
      setPeek(tile?.dataset.photo);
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
  }, [shortcuts, viewing]);
  const latest = useRef(0);
  async function attempt(fn: () => Promise<void>) {
    try {
      await fn();
      fail("");
    } catch (e) {
      fail((e as Error).message);
    }
  }
  const refresh = () =>
    attempt(async () => {
      const turn = ++latest.current;
      await flush();
      const next: Result = await api("suggest", s);
      if (turn !== latest.current) return;
      setResult(next);
      hide([]);
    });
  useEffect(() => {
    void attempt(async () => {
      await flush();
      setStatus(await api("analysis", s));
    });
    void refresh();
  }, []);
  const running = !!status?.running;
  useEffect(() => {
    if (!running) return;
    let step = status!.running!.step,
      timer = 0,
      stopped = false;
    const poll = () =>
      attempt(async () => {
        const next: Status = await api("analysis", s);
        if (stopped) return;
        setStatus(next);
        // Each finished step adds suggestions, so show them right away.
        if (next.running?.step !== step) {
          step = next.running?.step ?? step;
          void refresh();
          void attempt(loadGrades);
        }
      }).finally(() => {
        if (!stopped) timer = window.setTimeout(poll, 1000);
      });
    timer = window.setTimeout(poll, 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [running]);
  const free = useMemo(() => new Set(unstacked(b)), [b]);
  // Undoing a stack returns photos the current suggestions may not know about.
  const known = useMemo(() => new Set(result?.pool), [result]);
  const returned = result ? [...free].filter((id) => !known.has(id)).length : 0;
  const checked = useRef(0);
  useEffect(() => {
    if (returned && returned !== checked.current && !running) void refresh();
    checked.current = returned;
  }, [returned, running]);
  const cards = (result?.suggestions ?? [])
    .filter(
      (v) =>
        (!kind || (kind !== "low" && v.kinds.includes(kind))) &&
        !hidden.includes(v.id),
    )
    .map((item) => ({ item, ids: item.ids.filter((id) => free.has(id)) }))
    // Keep the open card, since trashing in the lightbox can be reversed.
    .filter((v) => v.ids.length > 1 || v.item.id === viewing?.item.id);
  const labelled = !!status?.done.labels;
  const queue = cards.map((c) => c.item.id).join("|");
  useEffect(() => {
    if (running || !labelled) return;
    const abort = new AbortController();
    void (async () => {
      for (const { item } of cards) {
        if (abort.signal.aborted) return;
        if (item.named || titles[item.id]) continue;
        try {
          const title = await api("title", s, { ids: item.ids }, abort.signal);
          if (title) setTitles((v) => ({ ...v, [item.id]: title }));
        } catch {
          // The plain title stays. Stop asking if the model is unavailable.
          return;
        }
      }
    })();
    return () => abort.abort();
  }, [queue, running, labelled]);
  function accept(ids: string[], name: string) {
    const pages = b.pages.filter((p) =>
      live(b, p).some((id) => ids.includes(id)),
    );
    if (
      pages.some(hasEdits) &&
      !confirm("This replaces page edits on some of these photos. Continue?")
    )
      return;
    edit((book) => stackPhotos(book, ids, name));
  }
  function trash(id: string, on = true) {
    edit((book) => setTrashed(book, [id], on));
  }
  const change = (data: object) =>
    attempt(async () => {
      await api("review", s, data);
      // Hiding low-quality photos leaves the suggestions as they are.
      if ("op" in data && (data.op === "keep" || data.op === "unkeep"))
        await loadGrades();
      else await refresh();
    });
  function dismiss(item: Suggestion) {
    hide((v) => [...v, item.id]);
    void attempt(async () => {
      await api("review", s, { op: "dismiss", ids: item.ids });
      setResult((v) => v && { ...v, dismissed: v.dismissed + 1 });
    });
  }
  const act = useRef<Actions>(null!);
  act.current = { accept, dismiss, trash, toggleSkip, view };
  const pending = status
    ? wanted.reduce((sum, v) => Math.max(sum, status.total - status.done[v]), 0)
    : 0;
  return (
    <main className="organizer auto" ref={grid}>
      {shortcuts && peek && b.photos[peek] && !b.photos[peek].trash && (
        <PhotoPeek b={b} s={s} id={peek} />
      )}
      {shortcuts && viewing && (
        <Lightbox
          {...{ b, s }}
          ids={viewing.ids}
          start={viewing.start}
          title={viewing.title}
          grades={grades.photos}
          skipped={skipOf(viewing.item)}
          toggleSkip={(id) => toggleSkip(viewing.item, id)}
          setTrash={trash}
          close={() => view(undefined)}
        />
      )}
      <section className="tools">
        <div className="tabs">
          {kinds.map(([key, name]) => (
            <button
              key={key}
              className={kind === key ? "selected" : ""}
              onClick={() => setKind(key)}
            >
              {name}
            </button>
          ))}
        </div>
        {kind !== "low" && (
          <small>
            {cards.length} suggestions · {free.size} unstacked photos
          </small>
        )}
        {(kind === "low" || !!cards.length) && (
          <small>
            Hold <kbd>V</kbd> over a photo for a full-size preview
          </small>
        )}
        <div className="flex" />
        {kind !== "low" && !!result?.dismissed && (
          <button onClick={() => void change({ op: "restore" })}>
            Restore {result.dismissed} dismissed
          </button>
        )}
      </section>
      {status &&
        (running ||
          pending > 0 ||
          status.errors.length > 0 ||
          status.failed > 0) && (
          <section className="analyze">
            {status.running ? (
              <div className="row">
                <Sparkles />
                <span>
                  {jobs[status.running.step][1]}
                  {status.running.preparing
                    ? "… getting ready"
                    : " · " +
                      status.running.done +
                      " of " +
                      status.running.total}
                </span>
                <progress
                  aria-label="Analysis progress"
                  max={status.running.total || 1}
                  value={
                    status.running.preparing ? undefined : status.running.done
                  }
                />
                <button
                  className="outline"
                  onClick={() => void attempt(() => api("stop", s))}
                >
                  Stop
                </button>
              </div>
            ) : (
              pending > 0 && (
                <>
                  <div className="row">
                    <button
                      className="primary"
                      onClick={() =>
                        void attempt(async () => {
                          await flush();
                          setStatus(await api("analyze", s, { steps: wanted }));
                        })
                      }
                    >
                      <Sparkles />
                      Analyze {pending} photos
                    </button>
                    {(Object.keys(jobs) as Step[]).map((step) => (
                      <label key={step} className="row">
                        <input
                          type="checkbox"
                          checked={wanted.includes(step)}
                          disabled={step === "vision"}
                          onChange={(e) =>
                            want(
                              e.target.checked
                                ? [...wanted, step]
                                : wanted.filter((v) => v !== step),
                            )
                          }
                        />
                        {jobs[step][0]}
                      </label>
                    ))}
                  </div>
                  <small>
                    Photos stay on this computer. Themes take about 2 seconds
                    per photo and need Ollama. The first run downloads a face
                    model for People (about 290 MB) and two models for Photo
                    quality (about 475 MB), plus Python packages. You can stop
                    and continue later.
                  </small>
                </>
              )
            )}
            {!running && status.failed > 0 && (
              <small>{status.failed} photos could not be analyzed.</small>
            )}
            {status.errors.map((e) => (
              <p key={e} className="error">
                {e}
              </p>
            ))}
          </section>
        )}
      {error && <p className="error">{error}</p>}
      {kind === "people" && !!result?.people.length && (
        <>
          <People s={s} people={result.people} change={change} />
          <div className="row">
            <Users />
            <small>
              Names and corrections improve suggestions. Face data is saved in
              this book's folder.
            </small>
            <div className="flex" />
            <button
              disabled={running}
              onClick={() => {
                if (confirm("Delete all face data and names for this book?"))
                  void attempt(async () => {
                    await api("review", s, { op: "forget" });
                    setStatus(await api("analysis", s));
                    await refresh();
                  });
              }}
            >
              <Trash2 />
              Delete face data
            </button>
          </div>
        </>
      )}
      {kind === "low" && <LowQuality {...{ b, s, grades, edit, change }} />}
      <div className="suggestions">
        {cards.map(({ item, ids }) => (
          <Card
            key={item.id}
            {...{ b, s, item, ids, act }}
            title={(!item.named && titles[item.id]) || item.title}
            skip={skipOf(item)}
          />
        ))}
      </div>
      {kind !== "low" && result && !cards.length && !running && (
        <p>
          {status?.done.vision
            ? "No suggestions left here."
            : "Analyze your photos to see suggested stacks."}
        </p>
      )}
      {kind !== "low" && !result && !error && <p>Looking for stacks…</p>}
    </main>
  );
}

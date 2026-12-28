import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  BookOpen,
  FolderOpen,
  Undo2,
  Redo2,
  Settings2,
  History,
  Download,
  LayoutGrid,
  PenTool,
  ArrowRight,
  X,
  Folder,
  ArrowUp,
  Check,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import "@fontsource-variable/inter/index.css";
import "@fontsource/lora/latin-400.css";
import "@fontsource/caveat/latin-400.css";
import "./style.css";
import { api, exportBook } from "./client";
import { useBook, type Session } from "./history";
import { Organizer } from "./Organizer";
import { Editor } from "./Editor";
import { Auto } from "./Auto";
import type { Grades } from "./analysis";
import { activePages, pixels, printable } from "./model";
function Brand() {
  return (
    <div className="brand">
      <BookOpen />
      Folio
    </div>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close?.();
      }}
    >
      <section role="dialog">
        <div className="row">
          <h2>{title}</h2>
          <div className="flex" />
          {close && (
            <button onClick={close}>
              <X />
            </button>
          )}
        </div>
        {children}
      </section>
    </div>
  );
}
function Snapshots({
  names,
  load,
}: {
  names: string[];
  load: (name: string) => void;
}) {
  return (
    <div className="list">
      {!names.length && <p>No snapshots yet.</p>}
      {names.map((name) => {
        const [time, count] = name.split(".")[0].split("-");
        return (
          <button key={name} onClick={() => load(name)}>
            {new Date(+time).toLocaleString()} · {count} pages <Undo2 />
          </button>
        );
      })}
    </div>
  );
}
function Welcome({ opened }: { opened: (data: Session) => void }) {
  const [path, setPath] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [broken, setBroken] = useState<string[]>(),
    [folder, setFolder] = useState<{
      path: string;
      parent: string;
      dirs: string[];
    }>();
  async function browse(path = "") {
    try {
      setFolder(await api("browse", "", { path }));
      fail("");
    } catch (e) {
      fail(String(e));
      setFolder(undefined);
    }
  }
  useEffect(() => {
    const last = localStorage.getItem("folio.lastProject");
    if (last) void open(last, undefined, true);
  }, []);
  async function open(path: string, recover?: string, resume = false) {
    wait(true);
    fail("");
    setFolder(undefined);
    setPath(path);
    try {
      const data = await api("open", "", { path, recover, resume });
      if (data.damaged) {
        setBroken(data.snapshots);
        return;
      }
      localStorage.setItem("folio.lastProject", data.root);
      opened(data);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="welcome">
      <header>
        <Brand />
        <div className="flex" />
        <small>Local photo book studio</small>
      </header>
      <div className="intro">
        <div className="art">
          <div />
          <div />
          <div />
        </div>
        <h1>Make a photo book</h1>
        <p>Open a folder of photos to start a book or continue editing.</p>
        <button className="primary" disabled={busy} onClick={() => browse()}>
          <FolderOpen />
          {busy ? "Reading photos…" : "Choose folder"}
          <ArrowRight />
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            open(path);
          }}
        >
          <input
            aria-label="Folder path"
            placeholder="Or paste a folder path"
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
          <button disabled={busy || !path.trim()} title="Open folder">
            <ArrowRight />
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
      <footer>
        Photos stay on this computer. Originals are never modified.
      </footer>
      {folder && (
        <Modal title="Choose a photo folder" close={() => setFolder(undefined)}>
          <div className="row">
            <button onClick={() => browse(folder.parent)}>
              <ArrowUp />
            </button>
            <small>{folder.path}</small>
          </div>
          <div className="list">
            {folder.dirs.map((d) => (
              <button key={d} onClick={() => browse(folder.path + "/" + d)}>
                <Folder />
                {d}
              </button>
            ))}
            {!folder.dirs.length && <small>No subfolders</small>}
          </div>
          <p>
            Includes subfolders. Project files are saved in .photobook here.
          </p>
          <button className="primary" onClick={() => open(folder.path)}>
            Open this folder
          </button>
        </Modal>
      )}
      {broken && (
        <Modal title="Damaged project" close={() => setBroken(undefined)}>
          <p>
            Choose a snapshot to recover. The damaged file will be backed up.
          </p>
          <Snapshots names={broken} load={(name) => open(path, name)} />
        </Modal>
      )}
    </div>
  );
}
function Studio({ session, exit }: { session: Session; exit: () => void }) {
  const { book: b, state, edit, travel, status, flush } = useBook(session);
  const pages = activePages(b),
    output = printable(b),
    s = session.s;
  const blankCount = output.length - pages.length;
  const [mode, setMode] = useState("Organize"),
    [id, go] = useState(""),
    [trash, setTrash] = useState(false);
  const [files, setFiles] = useState({
    missing: session.missing,
    skipped: session.skipped,
  });
  const [modal, show] = useState(""),
    [error, fail] = useState(""),
    [snapshots, list] = useState<string[]>([]),
    [busy, progress] = useState("");
  const [archive, ready] = useState("");
  const [grades, setGrades] = useState<Grades>({ photos: {}, kept: [] });
  async function loadGrades() {
    await flush();
    setGrades(await api("grades", s));
  }
  useEffect(() => {
    // Grades are optional here. The Auto classified view reports analysis errors.
    loadGrades().catch(() => {});
  }, []);
  const abort = useRef<AbortController | null>(null);
  async function run(fn: () => Promise<void>) {
    fail("");
    try {
      await flush();
      await fn();
    } catch (e) {
      if (!abort.current?.signal.aborted) fail(String(e));
    } finally {
      progress("");
      abort.current = null;
    }
  }
  function close() {
    show("");
    fail("");
    ready("");
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) close();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy]);
  const current =
    (mode === "Preview" ? output : pages).find((p) => p.id === id) ?? pages[0];
  return (
    <>
      <header>
        <button
          title="Close project"
          onClick={() =>
            run(async () => {
              await api("close", s);
              exit();
            })
          }
        >
          <Brand />
        </button>
        <span className="project" title={session.root}>
          {session.root.split("/").pop()}
        </span>
        <div className="flex" />
        <div className="tabs">
          {["Organize", "Auto classified", "Edit", "Preview"].map((v, i) => (
            <button
              key={v}
              className={mode === v ? "selected" : ""}
              disabled={
                (i > 0 && !pages.length) ||
                (v === "Edit" && !current?.ids.length)
              }
              onClick={() => {
                setMode(v);
                setTrash(false);
              }}
            >
              {[<LayoutGrid />, <Sparkles />, <PenTool />, <BookOpen />][i]}
              {v}
            </button>
          ))}
        </div>
        <div className="flex" />
        {status === "Saved" || status === "Saving…" ? (
          <small className="status">
            {status === "Saved" && <Check />}
            {status}
          </small>
        ) : (
          <button
            className="error"
            title={status}
            onClick={() => run(async () => {})}
          >
            Retry save
          </button>
        )}
        <button
          title="Undo"
          disabled={!state.past.length}
          onClick={() => travel()}
        >
          <Undo2 />
        </button>
        <button
          title="Redo"
          disabled={!state.future.length}
          onClick={() => travel(true)}
        >
          <Redo2 />
        </button>
        <button
          title="Snapshots"
          onClick={() =>
            run(async () => {
              list(await api("snapshots", s));
              show("Snapshots");
            })
          }
        >
          <History />
        </button>
        <button
          aria-label="Settings"
          title="Settings"
          onClick={() => show("Settings")}
        >
          <Settings2 />
          {!!(files.missing.length + files.skipped.length) && (
            <small className="error" title="Missing or skipped files">
              {files.missing.length + files.skipped.length}
            </small>
          )}
        </button>
        <button
          className="primary"
          disabled={!pages.length}
          onClick={() => show("Export")}
        >
          <Download />
          Export
        </button>
      </header>
      <Organizer
        active={mode === "Organize" || !current}
        shortcuts={!modal && !error}
        {...{ b, s, edit, trash, setTrash }}
        grades={grades.photos}
        open={(key) => {
          go(key);
          setMode("Edit");
        }}
      />
      {mode === "Auto classified" && current && (
        <Auto
          {...{ b, s, edit, flush, grades, loadGrades }}
          shortcuts={!modal && !error}
        />
      )}
      {(mode === "Edit" || mode === "Preview") && current && (
        <Editor
          {...{ b, s, edit, go }}
          shortcuts={!modal && !error}
          id={current.id}
          back={() => setMode("Organize")}
          preview={mode === "Preview"}
        />
      )}
      {modal && (
        <Modal title={modal} close={busy ? undefined : close}>
          {modal === "Settings" && (
            <>
              <h4>Page size in inches</h4>
              <div className="row">
                {[6, 7, 8].map((v) => (
                  <button
                    key={v}
                    className={b.w === v && b.h === v ? "dark" : "outline"}
                    onClick={() =>
                      edit((book) => {
                        book.w = book.h = v;
                      })
                    }
                  >
                    {v} × {v}
                  </button>
                ))}
              </div>
              <div className="row">
                {(["w", "h", "bleed"] as const).map((key, i) => (
                  <label key={key}>
                    {["Width", "Height", "Bleed"][i]}
                    <input
                      type="number"
                      step=".001"
                      min={i === 2 ? 0 : 1}
                      max={i === 2 ? 1 : 40}
                      defaultValue={b[key]}
                      key={b[key]}
                      onBlur={(e) => {
                        if (e.target.value && e.target.validity.valid)
                          edit((book) => {
                            book[key] = +e.target.value;
                          });
                        else e.target.value = String(b[key]);
                      }}
                    />
                  </label>
                ))}
              </div>
              <p>{pixels(b).join(" × ")} pixels including bleed · 300 DPI</p>
              <hr />
              <small>{session.root}</small>
              <div className="row">
                <button
                  disabled={!!busy}
                  onClick={() => {
                    progress("Scanning…");
                    run(async () => {
                      const result = await api("rescan", s, { rev: state.rev });
                      state.rev = result.rev;
                      setFiles(result);
                      edit(() => result.book);
                    });
                  }}
                >
                  <RefreshCw />
                  {busy || "Rescan folder"}
                </button>
                <button
                  onClick={() =>
                    run(async () => {
                      await api("close", s);
                      exit();
                    })
                  }
                >
                  <FolderOpen />
                  Close book
                </button>
              </div>
              {(["missing", "skipped"] as const).map(
                (k) =>
                  !!files[k].length && (
                    <details key={k}>
                      <summary>
                        {files[k].length} {k} files
                      </summary>
                      {files[k].map((f) => (
                        <p key={f}>{f}</p>
                      ))}
                    </details>
                  ),
              )}
              {files.skipped.length > 0 && (
                <small>Supported formats are JPEG, PNG and WebP.</small>
              )}
            </>
          )}
          {modal === "Snapshots" && (
            <>
              <p>
                Restore a saved version. Your current version will be saved
                first. Up to 20 snapshots are kept at five-minute intervals.
              </p>
              <Snapshots
                names={snapshots}
                load={(name) =>
                  run(async () => {
                    const restored = await api("restore", s, {
                      name,
                      rev: state.rev,
                    });
                    edit(() => restored);
                    close();
                  })
                }
              />
            </>
          )}
          {modal === "Export" && (
            <>
              <p>
                {output.length} JPEGs · {pixels(b).join(" × ")} px · 300 DPI
              </p>
              {blankCount > 0 && (
                <p>
                  {blankCount} blank {blankCount === 1 ? "page" : "pages"}{" "}
                  included to preserve spreads.
                </p>
              )}
              <p>
                Only photos placed on the page are included. Overflow stays in
                the book project.
              </p>
              {archive ? (
                <a
                  className="download"
                  href={archive}
                  download="Photo Book.zip"
                  onClick={() => window.setTimeout(close, 100)}
                >
                  Save Photo Book.zip
                </a>
              ) : busy ? (
                <div className="row">
                  {busy}
                  <button onClick={() => abort.current?.abort()}>Cancel</button>
                </div>
              ) : (
                <button
                  className="primary"
                  onClick={() => {
                    progress("Preparing…");
                    run(async () => {
                      abort.current = new AbortController();
                      ready(
                        await exportBook(b, s, progress, abort.current.signal),
                      );
                    });
                  }}
                >
                  <Download />
                  Prepare ZIP
                </button>
              )}
            </>
          )}
          {error && <p className="error">{error}</p>}
        </Modal>
      )}
      {error && !modal && (
        <Modal title="Something went wrong" close={close}>
          <p>{error}</p>
        </Modal>
      )}
    </>
  );
}
function App() {
  const [session, set] = useState<Session>();
  return session ? (
    <Studio
      session={session}
      exit={() => {
        localStorage.removeItem("folio.lastProject");
        set(undefined);
      }}
    />
  ) : (
    <Welcome opened={set} />
  );
}
createRoot(document.getElementById("root")!).render(<App />);

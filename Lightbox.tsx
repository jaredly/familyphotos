import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
import { src } from "./client";
import type { Book } from "./model";
import type { Grade } from "./quality";
// `ids` stays fixed while open, so a trashed photo can still be restored here.
export function Lightbox({
  b,
  s,
  ids,
  start,
  title,
  grades,
  skipped,
  toggleSkip,
  setTrash,
  close,
}: {
  b: Book;
  s: string;
  ids: string[];
  start: string;
  title: string;
  grades: Record<string, Grade>;
  skipped: string[];
  toggleSkip: (id: string) => void;
  setTrash: (id: string, trash: boolean) => void;
  close: () => void;
}) {
  const [at, go] = useState(ids.indexOf(start));
  const dialog = useRef<HTMLDialogElement>(null);
  const id = ids[at],
    { path, turns = 0, trash } = b.photos[id],
    out = skipped.includes(id),
    grade = grades[id];
  const move = (by: number) =>
    go((v) => Math.max(0, Math.min(ids.length - 1, v + by)));
  // The native dialog keeps focus inside and closes on Escape.
  useEffect(() => {
    dialog.current!.showModal();
    dialog.current!.focus();
  }, []);
  useEffect(() => {
    // Load the neighbors early so the arrows feel instant.
    for (const near of [ids[at + 1], ids[at - 1]])
      if (near) new Image().src = src(s, near, 1600);
  }, [at]);
  return (
    <dialog
      ref={dialog}
      className="lightbox"
      aria-label={title}
      tabIndex={-1}
      onClose={close}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const key = e.key.toLowerCase();
        if (key === "arrowleft") move(-1);
        else if (key === "arrowright") move(1);
        else if (e.repeat) return;
        else if (key === "x" && !trash) toggleSkip(id);
        else if (key === "backspace" || key === "delete") setTrash(id, !trash);
        else return;
        e.preventDefault();
      }}
    >
      <header>
        <span>{title}</span>
        <small>
          {at + 1} of {ids.length}
          {grade?.score !== undefined && " · Quality " + grade.score}
          {grade?.problems.map((v) => " · " + v)}
        </small>
        {(trash || out) && <strong>{trash ? "In trash" : "Left out"}</strong>}
        <div className="flex" />
        <button
          aria-label="Close"
          title="Close (Esc)"
          onClick={() => dialog.current!.close()}
        >
          <X />
        </button>
      </header>
      <div className="photo">
        <img
          key={id}
          src={src(s, id, 1600)}
          alt={path}
          style={{
            transform: `rotate(${turns * 90}deg)`,
            // The photo area is a size container, so a turned photo still fits.
            ...(turns % 2 ? { width: "100cqh", height: "100cqw" } : {}),
          }}
        />
        <button
          className="previous"
          aria-label="Previous photo"
          disabled={!at}
          onClick={() => move(-1)}
        >
          <ChevronLeft />
        </button>
        <button
          className="next"
          aria-label="Next photo"
          disabled={at === ids.length - 1}
          onClick={() => move(1)}
        >
          <ChevronRight />
        </button>
      </div>
      <footer>
        <button
          aria-pressed={out}
          disabled={!!trash}
          onClick={() => toggleSkip(id)}
        >
          {out ? <Check /> : <X />}
          {out ? "Include" : "Leave out"} <kbd>X</kbd>
        </button>
        <button aria-pressed={!!trash} onClick={() => setTrash(id, !trash)}>
          <Trash2 />
          {trash ? "Restore" : "Trash"} <kbd>Backspace</kbd>
        </button>
      </footer>
    </dialog>
  );
}

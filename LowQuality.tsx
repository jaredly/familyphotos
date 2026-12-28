import { useState } from "react";
import { EyeOff, Trash2 } from "lucide-react";
import { src } from "./client";
import { live, setTrashed, type Book } from "./model";
import type { Edit } from "./history";
import type { Grades } from "./analysis";
const ranges = [
  ["problems", "Likely problems"],
  ["10", "Lowest 10%"],
  ["25", "Lowest 25%"],
];
export function LowQuality({
  b,
  s,
  grades,
  edit,
  change,
}: {
  b: Book;
  s: string;
  grades: Grades;
  edit: Edit;
  change: (data: object) => Promise<void>;
}) {
  const [range, setRange] = useState("problems"),
    // Photos marked for trash.
    [picked, pick] = useState<string[]>([]);
  const kept = new Set(grades.kept);
  const graded = b.pages
    .flatMap((p) =>
      live(b, p).map((id, _, all) => ({
        id,
        stacked: all.length > 1,
        ...(grades.photos[id] ?? { problems: [] }),
      })),
    )
    .sort((x, y) => (x.score ?? 0) - (y.score ?? 0));
  const scored = graded.filter((a) => a.score !== undefined);
  const list = (
    range === "problems"
      ? graded.filter((a) => a.problems.length)
      : scored.slice(0, Math.ceil((scored.length * +range) / 100))
  ).filter((a) => !kept.has(a.id));
  // Nothing starts marked. The score is too rough to choose for anyone.
  const marked = (a: (typeof list)[number]) => picked.includes(a.id);
  const bad = list.filter(marked).map((a) => a.id),
    good = list.filter((a) => !marked(a)).map((a) => a.id);
  return (
    <>
      <div className="row lowTools">
        <select
          aria-label="Photos to show"
          value={range}
          onChange={(e) => setRange(e.target.value)}
        >
          {ranges.map(([key, name]) => (
            <option
              key={key}
              value={key}
              disabled={key !== ranges[0][0] && !scored.length}
            >
              {name}
            </option>
          ))}
        </select>
        <small>Worst first. Click a photo to mark it for trash.</small>
        <div className="flex" />
        {kept.size > 0 && (
          <button onClick={() => void change({ op: "unkeep" })}>
            Show {kept.size} hidden
          </button>
        )}
        <button
          disabled={!list.length}
          onClick={() =>
            // Mark everything, or unmark everything once it is all marked.
            pick(good.length ? list.map((a) => a.id) : [])
          }
        >
          {good.length || !list.length ? "Mark all" : "Unmark all"}
        </button>
        <button
          disabled={!good.length}
          title="Leave these photos in the book and out of this list"
          onClick={() => void change({ op: "keep", ids: good })}
        >
          <EyeOff />
          Hide {good.length} unmarked
        </button>
        <button
          className="primary"
          disabled={!bad.length}
          onClick={() => {
            edit((book) => setTrashed(book, bad, true));
            pick([]);
          }}
        >
          <Trash2 />
          Trash {bad.length} marked
        </button>
      </div>
      <div className="lowPhotos">
        {list.map((a) => {
          const on = marked(a),
            photo = b.photos[a.id];
          return (
            <div className="pick low" key={a.id} data-photo={a.id}>
              <button
                aria-pressed={on}
                aria-label={(on ? "Unmark " : "Mark ") + photo.path}
                onClick={() =>
                  pick(
                    on ? picked.filter((v) => v !== a.id) : [...picked, a.id],
                  )
                }
              >
                <img
                  loading="lazy"
                  src={src(s, a.id)}
                  alt=""
                  style={{
                    transform: "rotate(" + (photo.turns ?? 0) * 90 + "deg)",
                  }}
                />
              </button>
              <small>
                {on && <strong>Trash · </strong>}
                {a.score !== undefined && a.score + " · "}
                {a.problems.join(" · ") || "Low rank"}
                {a.stacked && " · in a stack"}
              </small>
            </div>
          );
        })}
      </div>
      {!list.length && (
        <p>
          {graded.some((a) => grades.photos[a.id])
            ? "No low-quality photos left to review."
            : "Analyze your photos to find blurry, dark and other low-quality ones."}
        </p>
      )}
    </>
  );
}

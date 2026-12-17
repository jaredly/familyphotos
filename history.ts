import { useEffect, useRef, useState } from "react";
import {
  applyPatches,
  enablePatches,
  produceWithPatches,
  type Patch,
} from "immer";
import { api } from "./client";
import type { Book } from "./model";
enablePatches();
export type Edit = (fn: (b: Book) => void | Book, key?: string) => void;
type Step = { redo: Patch[]; undo: Patch[]; key?: string; time: number };
export type Session = {
  s: string;
  root: string;
  rev: string;
  book: Book;
  missing: string[];
  skipped: string[];
};
export function useBook(session: Session) {
  const [book, setBook] = useState(session.book),
    [status, setStatus] = useState("Saved");
  const state = useRef({
    book,
    rev: session.rev,
    past: [] as Step[],
    future: [] as Step[],
    saved: book,
    running: null as Promise<void> | null,
    timer: 0,
  }).current;
  async function flush() {
    if (state.running) return state.running;
    state.running = (async () => {
      while (state.saved !== state.book) {
        const next = state.book;
        const result = await api("save", session.s, {
          rev: state.rev,
          book: next,
        });
        state.rev = result.rev;
        state.saved = next;
      }
      setStatus("Saved");
    })()
      .catch((e) => {
        setStatus(e.message);
        throw e;
      })
      .finally(() => (state.running = null));
    return state.running;
  }
  function update(next: Book) {
    state.book = next;
    setBook(next);
    setStatus("Saving…");
    clearTimeout(state.timer);
    state.timer = window.setTimeout(() => flush().catch(() => {}), 220);
  }
  const edit: Edit = (fn, key) => {
    const [next, redo, undo] = produceWithPatches(state.book, fn);
    if (!redo.length) return;
    const time = Date.now(),
      last = state.past.at(-1);
    if (
      key &&
      last?.key === key &&
      (key.startsWith("drag:") || time - last.time < 600) &&
      !state.future.length
    ) {
      last.redo.push(...redo);
      last.undo.unshift(...undo);
      last.time = time;
    } else state.past.push({ redo, undo, key, time });
    state.future = [];
    update(next);
  };
  function travel(forward = false) {
    const step = (forward ? state.future : state.past).pop();
    if (step) {
      (forward ? state.past : state.future).push(step);
      step.key = undefined;
      update(applyPatches(state.book, forward ? step.redo : step.undo));
    }
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        travel(e.shiftKey);
      }
    }
    function leave(e: BeforeUnloadEvent) {
      if (state.saved !== state.book) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("keydown", keys);
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("beforeunload", leave);
    };
  }, []);
  return { book, edit, travel, state, status, flush };
}

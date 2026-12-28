import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  appendFile,
  mkdtemp,
  readFile,
  rm,
  stat,
  unlink,
} from "node:fs/promises";
import exifr from "exifr";
import sharp from "sharp";
import { atomic, dir, hash, type Project } from "./storage";
import { live, uid, type Book } from "./model";
import {
  grade,
  measure,
  type Grade,
  type Measured,
  type Scores,
} from "./quality";
import {
  emptyReview,
  unstacked,
  type Face,
  type Item,
  type Label,
  type Person,
  type Review,
  type Suggestion,
} from "./suggest";
// Localhost only, so photos never leave this computer.
const ollama = "http://127.0.0.1:11434",
  model = "gemma4:e4b";
export const steps = ["vision", "faces", "grades", "labels"] as const;
export type Step = (typeof steps)[number];
// Change a version to recompute that step's results.
const versions = {
  vision: "vision-2",
  faces: "buffalo_l-1",
  grades: "topiq-1",
  labels: model + "-1",
  titles: model + "-1",
};
type Store = keyof typeof versions;
type Box = [number, number, number, number];
type Records = {
  vision: { print: string; gps?: [number, number]; quality: Measured };
  faces: { faces: { box: Box; px: number; score: number; vector: string }[] };
  grades: Scores;
  labels: Label;
  titles: { title: string };
};
export type Status = {
  total: number;
  done: Record<Step, number>;
  running?: { step: Step; done: number; total: number; preparing: boolean };
  failed: number;
  errors: string[];
};
export type Result = {
  suggestions: Suggestion[];
  people: Person[];
  pool: string[];
  dismissed: number;
};
export type Grades = { photos: Record<string, Grade>; kept: string[] };
type Target = { key: string; path: string };
const settings = [
  "home",
  "yard",
  "beach",
  "mountains_or_trail",
  "park",
  "city",
  "restaurant",
  "event_venue",
  "vehicle",
  "school_or_work",
  "other_indoor",
  "other_outdoor",
];
const string = { type: "string" };
const labelSchema = {
  type: "object",
  properties: {
    caption: string,
    setting: { type: "string", enum: settings },
    activity: string,
    objects: { type: "array", items: string, maxItems: 6 },
  },
  required: ["caption", "setting", "activity", "objects"],
};
// Spell out every key. With only the schema, the model can run on until the token limit.
const labelPrompt =
  "Describe this family-album photo so it can be grouped with similar photos. Reply with one compact JSON object with exactly these keys: caption (one short sentence), setting (one of " +
  settings.join(", ") +
  "), activity (1-4 words), objects (array of at most 6 short nouns).";
const floats = (s: string) => {
  const bytes = Uint8Array.from(Buffer.from(s, "base64"));
  return new Float32Array(bytes.buffer);
};
function environment() {
  // These can mix two macOS SDKs and break compiling.
  const { CPATH, SDKROOT, LIBRARY_PATH, C_INCLUDE_PATH, ...env } = process.env;
  return env;
}
async function visionHelper() {
  if (process.platform !== "darwin")
    throw Error("Visual similarity needs macOS.");
  const source = join(import.meta.dir, "helpers", "vision.swift");
  const out = join(
    import.meta.dir,
    "dist",
    "vision-" + hash(await readFile(source, "utf8")).slice(0, 12),
  );
  if (!(await Bun.file(out).exists())) {
    if (!Bun.which("xcrun"))
      throw Error("Install Xcode Command Line Tools: xcode-select --install");
    const build = Bun.spawn(["xcrun", "swiftc", "-O", source, "-o", out], {
      env: environment(),
      stdout: "ignore",
      stderr: "pipe",
    });
    const message = await new Response(build.stderr).text();
    if (await build.exited)
      throw Error("Cannot build the Vision helper: " + message.slice(-300));
  }
  return [out];
}
function python(script: string, purpose: string) {
  const uv = Bun.which("uv");
  if (!uv)
    throw Error("Install uv to " + purpose + ": https://docs.astral.sh/uv");
  const path = join(import.meta.dir, "helpers", script);
  return [uv, "run", "--quiet", "--script", path];
}
// Send one batch at a time to a helper that answers every line with one line.
async function pump(
  command: string[],
  todo: Target[],
  size: number,
  signal: AbortSignal,
  prepare: (t: Target) => Promise<string>,
  ready: () => void,
  save: (t: Target, reply: any) => Promise<void>,
) {
  const child = Bun.spawn(command, {
    env: environment(),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stop = () => child.kill();
  signal.addEventListener("abort", stop);
  let tail = "";
  const drained = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr)
      tail = (tail + decoder.decode(chunk, { stream: true })).slice(-400);
  })();
  const lines = (async function* () {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of child.stdout) {
      const parts = (rest + decoder.decode(chunk, { stream: true })).split(
        "\n",
      );
      rest = parts.pop()!;
      yield* parts;
    }
  })();
  async function next() {
    const { value, done } = await lines.next();
    signal.throwIfAborted();
    if (done) {
      await drained;
      throw Error("Photo helper stopped. " + tail.trim());
    }
    return JSON.parse(value);
  }
  try {
    await next();
    ready();
    for (let i = 0; i < todo.length; i += size) {
      const batch = todo.slice(i, i + size);
      const paths = await Promise.all(
        batch.map((t) => prepare(t).catch(() => "")),
      );
      signal.throwIfAborted();
      // An empty path makes the helper report that photo as failed.
      batch.forEach((t, j) =>
        child.stdin.write(
          JSON.stringify({ key: t.key, path: paths[j] }) + "\n",
        ),
      );
      await child.stdin.flush();
      for (const t of batch) await save(t, await next());
    }
  } finally {
    signal.removeEventListener("abort", stop);
    child.kill();
    await child.exited;
  }
}
async function gps(file: string): Promise<[number, number] | undefined> {
  const found = await exifr.gps(file).catch(() => undefined);
  if (found?.latitude || found?.longitude)
    return [found.latitude, found.longitude];
  for (const suffix of [".json", ".supplemental-metadata.json"]) {
    const geo = await Bun.file(file + suffix)
      .json()
      .then((v) => v.geoData)
      .catch(() => undefined);
    // Google writes zeros when the location is unknown.
    if (geo?.latitude || geo?.longitude) return [geo.latitude, geo.longitude];
  }
}
async function chat(
  prompt: string,
  format: object,
  signal: AbortSignal,
  image?: string,
) {
  const response = await fetch(ollama + "/api/chat", {
    method: "POST",
    signal,
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      format,
      options: { temperature: 0, num_ctx: 4096, num_predict: 300 },
      messages: [
        { role: "user", content: prompt, ...(image && { images: [image] }) },
      ],
    }),
  });
  if (!response.ok)
    throw Error("Ollama: " + (await response.text()).slice(0, 200));
  return JSON.parse((await response.json()).message.content);
}
async function checkOllama() {
  const found = await fetch(ollama + "/api/tags", {
    signal: AbortSignal.timeout(5000),
  })
    .then((r) => r.json())
    .catch(() => {
      throw Error("Ollama is not running. Start it to label photos.");
    });
  if (!found.models?.some((m: any) => m.name === model))
    throw Error("Run this first to label photos: ollama pull " + model);
}
export class Analysis {
  base: string;
  records = {
    vision: new Map<string, Records["vision"]>(),
    faces: new Map<string, Records["faces"]>(),
    grades: new Map<string, Records["grades"]>(),
    labels: new Map<string, Records["labels"]>(),
    titles: new Map<string, Records["titles"]>(),
  };
  review: Review = emptyReview();
  running: Status["running"];
  errors: string[] = [];
  failed = 0;
  private paths = new Map<string, string>();
  private abort?: AbortController;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(project: Project) {
    this.base = join(project.base, "analysis");
  }
  async load() {
    await dir(this.base);
    for (const store of Object.keys(versions) as Store[]) {
      const text = await readFile(this.file(store), "utf8").catch(() => "");
      for (const line of text.split("\n")) {
        try {
          const { key, version, ...record } = JSON.parse(line);
          if (version === versions[store]) this.records[store].set(key, record);
        } catch {
          // A stopped run can leave a partial last line. That photo runs again.
        }
      }
    }
    const saved = await readFile(join(this.base, "review.json"), "utf8").catch(
      (e) => {
        if (e.code !== "ENOENT") throw e;
      },
    );
    if (saved) this.review = { ...emptyReview(), ...JSON.parse(saved) };
    return this;
  }
  private file(store: Store) {
    return join(this.base, store + ".jsonl");
  }
  private async add<T extends Store>(
    store: T,
    key: string,
    record: Records[T],
  ) {
    // Start on a new line in case the last write was cut short.
    await appendFile(
      this.file(store),
      "\n" + JSON.stringify({ key, version: versions[store], ...record }),
    );
    (this.records[store] as Map<string, Records[T]>).set(key, record);
  }
  // Results follow the file, so replacing a photo analyzes it again.
  private async targets(project: Project, book: Book) {
    const out = new Map<string, Target>();
    await Promise.all(
      book.pages
        .flatMap((p) => live(book, p))
        .map(async (id) => {
          try {
            const path = await project.source(book.photos[id].path);
            const key = hash(
              book.photos[id].path + ":" + (await stat(path)).mtimeMs,
            );
            out.set(id, { key, path });
            this.paths.set(key, path);
          } catch {
            // Missing files are already listed in Settings.
          }
        }),
    );
    return out;
  }
  async status(project: Project, book: Book): Promise<Status> {
    const all = [...(await this.targets(project, book)).values()];
    const count = (step: Step) =>
      all.filter((t) => this.records[step].has(t.key)).length;
    return {
      total: all.length,
      done: {
        vision: count("vision"),
        faces: count("faces"),
        grades: count("grades"),
        labels: count("labels"),
      },
      running: this.running,
      failed: this.failed,
      errors: this.errors,
    };
  }
  async start(project: Project, book: Book, wanted: Step[]) {
    if (this.running) throw Error("Photos are already being analyzed");
    const abort = (this.abort = new AbortController());
    this.errors = [];
    this.failed = 0;
    this.running = { step: "vision", done: 0, total: 0, preparing: true };
    void (async () => {
      try {
        const all = [...(await this.targets(project, book)).values()];
        for (const step of steps.filter((v) => wanted.includes(v))) {
          const todo = all.filter((t) => !this.records[step].has(t.key));
          if (!todo.length || abort.signal.aborted) continue;
          this.running = { step, done: 0, total: todo.length, preparing: true };
          try {
            await this[step](todo, abort.signal);
          } catch (e) {
            // One missing tool should not block the other steps.
            if (!abort.signal.aborted) this.errors.push((e as Error).message);
          }
        }
      } catch (e) {
        this.errors.push((e as Error).message);
      } finally {
        this.running = undefined;
      }
    })();
  }
  stop() {
    this.abort?.abort();
  }
  private ready = () => {
    this.running!.preparing = false;
  };
  private async finish<T extends Step>(
    step: T,
    key: string,
    record?: Records[T],
  ) {
    if (record) await this.add(step, key, record);
    else this.failed++;
    this.running!.done++;
  }
  // Small upright copies are much faster to read than the originals.
  private async copies(
    command: string[],
    todo: Target[],
    signal: AbortSignal,
    save: (t: Target, reply: any, copy: string) => Promise<void>,
  ) {
    const folder = await mkdtemp(join(tmpdir(), "folio-analysis-"));
    try {
      await pump(
        command,
        todo,
        12,
        signal,
        async (t) => {
          const copy = join(folder, t.key + ".jpg");
          await sharp(t.path)
            .rotate()
            .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
            .flatten({ background: "white" })
            .jpeg({ quality: 90 })
            .toFile(copy);
          return copy;
        },
        this.ready,
        async (t, reply) => {
          const copy = join(folder, t.key + ".jpg");
          await save(t, reply, copy);
          await rm(copy, { force: true });
        },
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
  private async vision(todo: Target[], signal: AbortSignal) {
    await this.copies(
      await visionHelper(),
      todo,
      signal,
      async (t, { print, faces }, copy) => {
        if (!print) return this.finish("vision", t.key);
        const { data, info } = await sharp(copy)
          .greyscale()
          .raw()
          .toBuffer({ resolveWithObject: true });
        await this.finish("vision", t.key, {
          print,
          gps: await gps(t.path),
          quality: measure(data, info.width, info.height, faces),
        });
      },
    );
  }
  private async grades(todo: Target[], signal: AbortSignal) {
    await this.copies(
      python("grade.py", "grade photos"),
      todo,
      signal,
      (t, { technical, appeal }) =>
        this.finish(
          "grades",
          t.key,
          Number.isFinite(technical) && Number.isFinite(appeal)
            ? { technical, appeal }
            : undefined,
        ),
    );
  }
  private async faces(todo: Target[], signal: AbortSignal) {
    await pump(
      python("faces.py", "find people"),
      todo,
      8,
      signal,
      async (t) => t.path,
      this.ready,
      (t, { faces }) => this.finish("faces", t.key, faces && { faces }),
    );
  }
  private async labels(todo: Target[], signal: AbortSignal) {
    await checkOllama();
    this.ready();
    for (const t of todo) {
      let label: Label | undefined;
      try {
        const image = await sharp(t.path)
          .rotate()
          .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
          .flatten({ background: "white" })
          .jpeg({ quality: 88 })
          .toBuffer();
        const v = await chat(
          labelPrompt,
          labelSchema,
          AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
          image.toString("base64"),
        );
        label = {
          caption: String(v.caption),
          setting: String(v.setting),
          activity: String(v.activity),
          objects: [v.objects].flat().slice(0, 6).map(String),
        };
      } catch {
        signal.throwIfAborted();
        // Stop if Ollama itself went away, otherwise skip just this photo.
        await checkOllama();
      }
      await this.finish("labels", t.key, label);
    }
  }
  private grade(key: string) {
    return grade(
      this.records.vision.get(key)?.quality,
      this.records.grades.get(key),
    );
  }
  async graded(project: Project, book: Book): Promise<Grades> {
    const photos: Grades["photos"] = {};
    for (const [id, { key }] of await this.targets(project, book))
      if (this.records.vision.has(key) || this.records.grades.has(key))
        photos[id] = this.grade(key);
    return { photos, kept: this.review.kept };
  }
  async suggest(project: Project, book: Book): Promise<Result> {
    const items: Item[] = [],
      faces: Face[] = [];
    for (const [id, { key }] of await this.targets(project, book)) {
      const seen = this.records.vision.get(key),
        photo = book.photos[id];
      items.push({
        id,
        date: photo.date,
        dated: photo.source !== "Modified",
        gps: seen?.gps,
        print: seen && floats(seen.print),
        label: this.records.labels.get(key),
      });
      // Tiny or doubtful faces cause wrong matches.
      this.records.faces.get(key)?.faces.forEach((f, i) => {
        if (f.score >= 0.6 && f.px >= 60)
          faces.push({
            key: key + "-" + i,
            photo: id,
            vector: floats(f.vector),
          });
      });
    }
    const pool = unstacked(book).filter((id) => items.some((a) => a.id === id));
    const worker = new Worker(new URL("./suggest-worker.ts", import.meta.url));
    try {
      const result = await new Promise<Pick<Result, "people" | "suggestions">>(
        (resolve, reject) => {
          worker.onmessage = (e) => resolve(e.data);
          worker.onerror = (e) => reject(Error(e.message));
          worker.postMessage({ items, pool, faces, review: this.review });
        },
      );
      for (const s of result.suggestions.filter((v) => !v.named))
        s.title = this.records.titles.get(titleKey(s.ids))?.title ?? s.title;
      return { ...result, pool, dismissed: this.review.dismissed.length };
    } finally {
      worker.terminate();
    }
  }
  // Name a group from its captions. Returns nothing when the photos have no labels.
  async title(
    project: Project,
    book: Book,
    ids: string[],
    signal: AbortSignal,
  ) {
    const key = titleKey(ids),
      cached = this.records.titles.get(key);
    if (cached) return cached.title;
    if (this.running) return;
    const targets = await this.targets(project, book);
    const captions = ids.flatMap((id) => {
      const label = this.records.labels.get(targets.get(id)?.key ?? "");
      return label ? [label.caption] : [];
    });
    if (captions.length < 2) return;
    const { title } = await chat(
      'These captions describe photos on one photo-book page. Reply with compact JSON {"title": a specific, natural title of 2 to 5 words for what they share}.\n\n' +
        captions.map((c) => "- " + c).join("\n"),
      { type: "object", properties: { title: string }, required: ["title"] },
      AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    );
    if (typeof title !== "string" || !title.trim()) return;
    await this.add("titles", key, { title: title.trim().slice(0, 60) });
    return title.trim().slice(0, 60);
  }
  private save(change: (r: Review) => void) {
    const result = this.writes.then(async () => {
      const next = structuredClone(this.review);
      change(next);
      await atomic(join(this.base, "review.json"), JSON.stringify(next));
      this.review = next;
    });
    this.writes = result.catch(() => {});
    return result;
  }
  dismiss(ids: string[]) {
    return this.save((r) => {
      r.dismissed.push(ids);
    });
  }
  restore() {
    return this.save((r) => {
      r.dismissed = [];
    });
  }
  keep(ids: string[]) {
    return this.save((r) => {
      r.kept = [...new Set([...r.kept, ...ids])];
    });
  }
  unkeep() {
    return this.save((r) => {
      r.kept = [];
    });
  }
  // Saves a name or a merge: these faces now belong to exactly this person.
  person(name: string, faces: string[], replaces: string[]) {
    return this.save((r) => {
      const taken = new Set(faces);
      const id =
        replaces.find((v) => r.people.some((p) => p.id === v)) ?? uid();
      r.people = r.people
        .filter((p) => !replaces.includes(p.id))
        .map((p) => ({ ...p, faces: p.faces.filter((f) => !taken.has(f)) }));
      r.people.push({ id, name: name.trim().slice(0, 60), faces });
      // Faces removed from any of the merged groups stay out of the result.
      for (const [f, ids] of Object.entries(r.not))
        r.not[f] = [
          ...new Set(ids.map((v) => (replaces.includes(v) ? id : v))),
        ].filter((v) => v !== id || !taken.has(f));
    });
  }
  // Save the remaining faces too, so an unnamed person keeps this correction.
  exclude(person: Person, face: string) {
    return this.save((r) => {
      const known = r.people.find((p) => p.id === person.id),
        id = known?.id ?? uid(),
        faces = person.faces.filter((f) => f !== face);
      if (known) known.faces = faces;
      else r.people.push({ id, name: person.name, faces });
      r.not[face] = [...(r.not[face] ?? []), id];
    });
  }
  async forgetFaces() {
    if (this.running) throw Error("Stop the analysis first");
    await unlink(this.file("faces")).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    this.records.faces.clear();
    await this.save((r) => {
      r.people = [];
      r.not = {};
    });
  }
  face(face: string) {
    const [key, index] = face.split("-");
    const found = this.records.faces.get(key)?.faces[+index],
      path = this.paths.get(key);
    if (!found || !path) throw Error("Unknown face");
    return { box: found.box, path };
  }
}
const titleKey = (ids: string[]) => hash([...ids].sort().join());

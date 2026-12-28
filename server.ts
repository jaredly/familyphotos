import { join, basename, dirname } from "node:path";
import { rename, readdir, realpath, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { ZipFile } from "yazl";
import { Readable } from "node:stream";
import sharp from "sharp";
import { Project, hash } from "./storage";
import { Analysis, steps } from "./analysis";
import { empty, validate, uid, printable, placed, type Book } from "./model";
const build = await Bun.build({
  entrypoints: ["./app.tsx"],
  outdir: "./dist",
  target: "browser",
  minify: true,
  loader: { ".woff2": "file", ".woff": "file" },
});
if (!build.success) throw new AggregateError(build.logs);
const assets = new Map(
  build.outputs.map((o) => ["/" + basename(o.path), o.path]),
);
const html =
  '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Folio · Photo books</title><link rel=stylesheet href="/app.css"><div id="root"></div><script type=module src="/app.js"></script>';
type Session = { project: Project; rev: string; book: Book };
const sessions = new Map<string, Session>();
// One per folder, so reloading the browser keeps a running analysis.
const analyses = new Map<string, Promise<Analysis>>();
function analysisFor(project: Project) {
  let found = analyses.get(project.root);
  if (!found) {
    found = new Analysis(project).load();
    analyses.set(project.root, found);
    found.catch(() => analyses.delete(project.root));
  }
  return found;
}
const exportsMap = new Map<
  string,
  { folder: string; count: number; session: string }
>();
let lock = Promise.resolve();
function serial<T>(fn: () => Promise<T>) {
  const result = lock.then(fn);
  lock = result.then(
    () => {},
    () => {},
  );
  return result;
}
let busy = 0;
const waiting: (() => void)[] = [];
async function limited<T>(fn: () => Promise<T>) {
  if (busy >= 5) await new Promise<void>((r) => waiting.push(r));
  else busy++;
  try {
    return await fn();
  } finally {
    if (waiting.length) waiting.shift()!();
    else busy--;
  }
}
const json = Response.json;
async function thumbnail(project: Project, path: string, size: number) {
  const file = join(
    project.base,
    "thumbnails",
    hash(path + ":" + (await stat(path)).mtimeMs + ":" + size) + ".jpg",
  );
  if (!(await Bun.file(file).exists())) {
    const buf = await sharp(path)
      .rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" })
      .jpeg({ quality: 86 })
      .toBuffer();
    const tmp = file + "." + uid();
    await Bun.write(tmp, buf);
    await rename(tmp, file);
  }
  if ((await realpath(file)) !== file) throw Error("Invalid cache");
  return file;
}
async function api(action: string, req: Request, url: URL) {
  const token = url.searchParams.get("s") || "";
  if (action === "browse") {
    const path = await realpath((await req.json()).path || homedir());
    const dirs = (await readdir(path, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort();
    return json({ path, parent: dirname(path), dirs });
  }
  if (action === "open")
    return serial(async () => {
      const { path, recover, resume } = await req.json();
      if (!path.trim()) throw Error("Enter a folder path");
      const root = await realpath(path.replace(/^~\//, homedir() + "/"));
      if (!(await stat(root)).isDirectory()) throw Error("Choose a folder");
      const project = new Project(root);
      if (resume && !(await Bun.file(project.file).exists()))
        throw Error("Previous project unavailable. Choose a photo folder.");
      await project.init();
      const raw = await project.read().catch((e) => {
        if (e.code !== "ENOENT") throw e;
        return null;
      });
      let book = empty(),
        rev = hash(raw ?? "");
      if (raw !== null) {
        try {
          book = JSON.parse(raw);
          validate(book);
        } catch {
          const snapshots = await project.snapshots();
          if (!snapshots.includes(recover))
            return json({ damaged: true, snapshots });
          book = JSON.parse(
            await project.read(join(project.base, "snapshots", recover)),
          );
          validate(book);
          await Bun.write(
            join(project.base, "damaged-" + uid() + ".json"),
            raw,
          );
        }
      }
      await project.scan(book, raw === null);
      if (raw === null || recover) rev = await project.save(book, rev);
      const s = uid();
      sessions.set(s, { project, rev, book });
      return json({
        s,
        root,
        book,
        rev,
        skipped: project.skipped,
        missing: project.missing,
      });
    });
  const session = sessions.get(token);
  if (!session) throw Error("Reopen the project to reconnect.");
  const { project } = session;
  if (action === "photo") {
    const id = url.searchParams.get("id")!,
      size = Number(url.searchParams.get("size"));
    const a = session.book.photos[id];
    if (!a) throw Error("Unknown image");
    const path = await project.source(a.path);
    if (!size)
      return new Response(Bun.file(path), {
        headers: {
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    if (![360, 1600].includes(size)) throw Error("Invalid size");
    return limited(
      async () =>
        new Response(Bun.file(await thumbnail(project, path, size)), {
          headers: { "Cache-Control": "private,max-age=3600" },
        }),
    );
  }
  if (action === "face") {
    const { box, path } = (await analysisFor(project)).face(
      url.searchParams.get("id")!,
    );
    return limited(async () => {
      const image = sharp(await thumbnail(project, path, 1600)),
        { width, height } = await image.metadata();
      const side = Math.round(
        Math.min(
          width,
          height,
          1.4 * Math.max((box[2] - box[0]) * width, (box[3] - box[1]) * height),
        ),
      );
      const place = (from: number, to: number, size: number) =>
        Math.round(
          Math.max(
            0,
            Math.min(size - side, ((from + to) / 2) * size - side / 2),
          ),
        );
      const crop = await image
        .extract({
          left: place(box[0], box[2], width),
          top: place(box[1], box[3], height),
          width: side,
          height: side,
        })
        .resize(160, 160)
        .jpeg({ quality: 86 })
        .toBuffer();
      return new Response(new Uint8Array(crop), {
        headers: {
          "Content-Type": "image/jpeg",
          // Not stored, so deleting face data leaves no copies in the browser.
          "Cache-Control": "no-store",
        },
      });
    });
  }
  if (action === "analysis") {
    const analysis = await analysisFor(project);
    return json(await analysis.status(project, session.book));
  }
  if (action === "analyze") {
    const analysis = await analysisFor(project),
      wanted = (await req.json()).steps;
    await analysis.start(
      project,
      session.book,
      steps.filter((v) => wanted.includes(v)),
    );
    return json(await analysis.status(project, session.book));
  }
  if (action === "stop") {
    (await analysisFor(project)).stop();
    return json(true);
  }
  if (action === "suggest")
    return json(
      await (await analysisFor(project)).suggest(project, session.book),
    );
  if (action === "grades")
    return json(
      await (await analysisFor(project)).graded(project, session.book),
    );
  if (action === "title") {
    const analysis = await analysisFor(project),
      { ids } = await req.json();
    return json(
      (await analysis.title(project, session.book, ids, req.signal)) ?? null,
    );
  }
  if (action === "review") {
    const analysis = await analysisFor(project),
      change = await req.json();
    if (change.op === "dismiss") await analysis.dismiss(change.ids);
    else if (change.op === "restore") await analysis.restore();
    else if (change.op === "keep") await analysis.keep(change.ids);
    else if (change.op === "unkeep") await analysis.unkeep();
    else if (change.op === "person")
      await analysis.person(change.name, change.faces, change.replaces);
    else if (change.op === "exclude")
      await analysis.exclude(change.person, change.face);
    else if (change.op === "forget") await analysis.forgetFaces();
    else throw Error("Unknown change");
    return json(true);
  }
  if (action === "close") {
    sessions.delete(token);
    return json(true);
  }
  if (action === "save" || action === "restore" || action === "rescan")
    return serial(async () => {
      const { book, rev, name } = await req.json();
      if (rev !== session.rev) throw Error("Outdated revision");
      if (action === "restore") {
        if (!(await project.snapshots()).includes(name))
          throw Error("Snapshot unavailable");
        const restored = JSON.parse(
          await project.read(join(project.base, "snapshots", name)),
        );
        validate(restored);
        await project.snapshot(JSON.stringify(session.book), Date.now(), true);
        return json(restored);
      }
      const next = action === "rescan" ? structuredClone(session.book) : book;
      if (action === "rescan") await project.scan(next);
      session.rev = await project.save(next, rev);
      session.book = next;
      return json({
        rev: session.rev,
        book: action === "rescan" ? next : undefined,
        skipped: project.skipped,
        missing: project.missing,
      });
    });
  if (action === "snapshots") return json(await project.snapshots());
  if (action === "begin") {
    const book = session.book;
    for (const [i, p] of printable(book).entries()) {
      await Promise.all(
        placed(book, p).map(async (id) => {
          const path = book.photos[id].path;
          try {
            await project.source(path);
          } catch {
            throw Error("Missing photo on page " + (i + 1) + " · " + path);
          }
        }),
      );
    }
    const key = uid(),
      folder = await mkdtemp(join(tmpdir(), "folio-"));
    exportsMap.set(key, { folder, count: 0, session: token });
    setTimeout(() => {
      if (exportsMap.delete(key)) rm(folder, { recursive: true, force: true });
    }, 7200000).unref();
    return json(key);
  }
  const key = url.searchParams.get("key")!,
    job = exportsMap.get(key);
  if (!job || job.session !== token) throw Error("Unknown export");
  const { folder, count } = job;
  if (action === "render") {
    await sharp(Buffer.from(await req.arrayBuffer()))
      .withMetadata({ density: 300 })
      .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
      .toFile(join(folder, count + ".jpg"));
    job.count++;
    return json(true);
  }
  exportsMap.delete(key);
  if (action === "zip") {
    const zip = new ZipFile();
    for (let i = 0; i < count; i++)
      zip.addFile(
        join(folder, i + ".jpg"),
        String(i + 1).padStart(Math.max(3, String(count).length), "0") + ".jpg",
        { compress: false },
      );
    zip.end();
    let cleaned = false;
    const cleanup = () => {
      if (!cleaned) {
        cleaned = true;
        void rm(folder, { recursive: true, force: true });
      }
    };
    zip.on("error", (err) => (zip.outputStream as Readable).destroy(err));
    zip.outputStream.once("close", cleanup);
    zip.outputStream.once("end", cleanup);
    return new Response(
      Readable.toWeb(zip.outputStream) as unknown as ReadableStream,
      {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="Photo Book.zip"',
        },
      },
    );
  }
  await rm(folder, { recursive: true, force: true });
  return json(true);
}
setInterval(
  () =>
    serial(async () => {
      for (const { project, rev } of sessions.values()) {
        try {
          const data = await project.read();
          if (hash(data) === rev) await project.snapshot(data);
        } catch (e) {
          console.error(e);
        }
      }
    }),
  300000,
);
const port = Number(process.env.PORT || 3210);
const origin = "http://127.0.0.1:" + port;
Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 120,
  maxRequestBodySize: 512 * 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url),
      path = url.pathname;
    if (
      req.headers.get("host") !== url.host ||
      ![origin, "http://localhost:" + port].includes(url.origin) ||
      (req.headers.get("origin") && req.headers.get("origin") !== url.origin)
    )
      return new Response("Denied", { status: 403 });
    if (path === "/")
      return new Response(html, {
        headers: {
          "Content-Type": "text/html",
          "Referrer-Policy": "no-referrer",
        },
      });
    if (assets.has(path)) return new Response(Bun.file(assets.get(path)!));
    const action = path.slice(1);
    if (
      !["photo", "zip", "face"].includes(action) &&
      req.headers.get("X-Folio") !== "1"
    )
      return new Response("Denied", { status: 403 });
    try {
      return await api(action, req, url);
    } catch (e) {
      return new Response((e as Error).message, { status: 400 });
    }
  },
});
console.log(origin);

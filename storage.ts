import { join, relative, resolve, extname } from "node:path";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  lstat,
  realpath,
  unlink,
} from "node:fs/promises";
import exifr from "exifr";
import sharp from "sharp";
import { empty, page, uid, validate, type Book, type Photo } from "./model";
export const hash = (s: string) =>
  new Bun.CryptoHasher("sha256").update(s).digest("hex");
export async function dir(path: string) {
  await mkdir(path, { recursive: true });
  if ((await realpath(path)) !== path)
    throw Error("Linked project directories are unsupported");
  return path;
}
export async function atomic(path: string, data: string) {
  const tmp = path + "." + uid();
  await Bun.write(tmp, data);
  await rename(tmp, path);
}
export class Project {
  root: string;
  base: string;
  file: string;
  paths = new Set<string>();
  skipped: string[] = [];
  missing: string[] = [];
  constructor(root: string) {
    this.root = root;
    this.base = join(root, ".photobook");
    this.file = join(this.base, "project.json");
  }
  async init() {
    await dir(this.base);
    await dir(join(this.base, "snapshots"));
    await dir(join(this.base, "thumbnails"));
  }
  async source(path: string) {
    const file = resolve(this.root, path);
    if (
      relative(this.root, file) !== path ||
      !this.paths.has(path) ||
      (await realpath(file)) !== file ||
      !(await stat(file)).isFile()
    )
      throw Error("Unavailable photo: " + path);
    return file;
  }
  async scan(b: Book, add = true) {
    const known = new Set(Object.values(b.photos).map((a) => a.path));
    const files: string[] = [];
    this.paths.clear();
    this.skipped = [];
    const walk = async (folder: string) => {
      for (const e of await readdir(folder, { withFileTypes: true })) {
        if (
          e.name.startsWith(".") ||
          e.isSymbolicLink() ||
          e.name === "node_modules"
        )
          continue;
        const file = join(folder, e.name),
          path = relative(this.root, file);
        if (e.isDirectory()) await walk(file);
        else if (e.isFile()) {
          if (/\.(jpe?g|png|webp)$/i.test(path)) {
            files.push(path);
            this.paths.add(path);
          } else if (extname(path).toLowerCase() !== ".json")
            this.skipped.push(path);
        }
      }
    };
    await walk(this.root);
    this.missing = [...known].filter((path) => !this.paths.has(path));
    if (!add) return 0;
    const added: Photo[] = [];
    const queue = files.filter((path) => !known.has(path));
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        while (queue.length) {
          const path = queue.pop()!;
          try {
            const file = await this.source(path),
              m = await sharp(file).metadata();
            const rotation = (m.orientation ?? 1) >= 5;
            let date = (
                await exifr.parse(file, ["DateTimeOriginal"]).catch(() => null)
              )?.DateTimeOriginal?.getTime?.(),
              source = "EXIF";
            if (!date)
              for (const suffix of [".json", ".supplemental-metadata.json"]) {
                try {
                  const side = file + suffix;
                  if ((await realpath(side)) !== side) continue;
                  date =
                    Number(
                      JSON.parse(await readFile(side, "utf8")).photoTakenTime
                        ?.timestamp,
                    ) * 1000;
                  if (date) {
                    source = "Google Photos";
                    break;
                  }
                } catch {}
              }
            if (!date) {
              date = (await stat(file)).mtimeMs;
              source = "Modified";
            }
            added.push({
              path,
              date,
              source,
              w: rotation ? m.height : m.width,
              h: rotation ? m.width : m.height,
              x: 0.5,
              y: 0.5,
              z: 1,
            });
          } catch {
            this.skipped.push(path);
            this.paths.delete(path);
          }
        }
      }),
    );
    for (const a of added.sort(
      (a, b) => a.date - b.date || a.path.localeCompare(b.path),
    )) {
      const id = uid();
      b.photos[id] = a;
      b.pages.push(page([id]));
    }
    return added.length;
  }
  async read(path = this.file) {
    if ((await lstat(path)).isSymbolicLink())
      throw Error("Linked files are unsupported");
    return readFile(path, "utf8");
  }
  async snapshots() {
    return (await readdir(join(this.base, "snapshots")))
      .filter((f) => /^\d+-\d+\.json$/.test(f))
      .sort()
      .reverse();
  }
  async snapshot(data: string, now = Date.now(), force = false) {
    const list = await this.snapshots();
    if (list.length && !force) {
      const last = list[0];
      if (
        now - Number(last.split("-")[0]) < 300000 ||
        (await this.read(join(this.base, "snapshots", last))) === data
      )
        return;
    }
    const b = JSON.parse(data);
    validate(b);
    const name =
      now +
      "-" +
      b.pages.filter((p: any) =>
        p.ids.some((id: string) => !b.photos[id].trash),
      ).length +
      ".json";
    await atomic(join(this.base, "snapshots", name), data);
    for (const old of list.slice(19))
      if (old !== name) await unlink(join(this.base, "snapshots", old));
  }
  async save(b: Book, rev: string) {
    validate(b);
    const current = await this.read().catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return "";
    });
    if (hash(current) !== rev)
      throw Error("Project changed on disk. Reopen before editing.");
    const data = JSON.stringify(b);
    await atomic(this.file, data);
    return hash(data);
  }
}

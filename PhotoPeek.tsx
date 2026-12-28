import { src } from "./client";
import type { Book } from "./model";

export function PhotoPeek({ b, s, id }: { b: Book; s: string; id: string }) {
  const { path, turns = 0 } = b.photos[id];
  return (
    <div className="overlay peek" role="dialog" aria-label="Quick preview">
      <img
        src={src(s, id, 1600)}
        alt={path}
        style={{
          transform: `rotate(${turns * 90}deg)`,
          ...(turns % 2 ? { width: "100dvh", height: "100vw" } : {}),
        }}
      />
    </div>
  );
}

// Photo quality from pixel measurements and the TOPIQ models in helpers/grade.py.
// The analysis files keep raw values, so grading rules can change without a rescan.
export type Measured = {
  focus: number;
  faceFocus?: number;
  mean: number;
  dark: number;
  bright: number;
};
type Area = [left: number, top: number, right: number, bottom: number];
// Compare fine detail with coarser detail nearby. Blur removes the fine part first,
// so this depends far less on the subject than plain edge strength does.
// The weaker direction counts, because motion blurs only one.
function detail(data: Uint8Array, width: number, area: Area) {
  let fineX = 0,
    fineY = 0,
    wideX = 0,
    wideY = 0,
    sum = 0,
    squares = 0,
    n = 0;
  for (let y = area[1]; y < area[3]; y++)
    for (let x = area[0]; x < area[2]; x++) {
      const i = y * width + x,
        v = data[i];
      fineX += (data[i + 1] - v) ** 2;
      fineY += (data[i + width] - v) ** 2;
      wideX += (data[i + 4] - v) ** 2;
      wideY += (data[i + 4 * width] - v) ** 2;
      sum += v;
      squares += v * v;
      n++;
    }
  if (!n) return;
  // Plain areas such as sky say nothing about focus.
  if (squares / n - (sum / n) ** 2 < 60) return;
  return Math.min(fineX / (wideX + n), fineY / (wideY + n));
}
// `data` is one byte per pixel. Faces are [left, top, right, bottom] from 0 to 1.
export function measure(
  data: Uint8Array,
  width: number,
  height: number,
  faces: Area[] = [],
): Measured {
  const right = width - 4,
    bottom = height - 4,
    tiles: number[] = [];
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      tiles.push(
        detail(data, width, [
          Math.floor((x * right) / 8),
          Math.floor((y * bottom) / 8),
          Math.floor(((x + 1) * right) / 8),
          Math.floor(((y + 1) * bottom) / 8),
        ]) ?? 0,
      );
  tiles.sort((a, b) => b - a);
  // Only a few tiles need to be sharp, so blurred backgrounds are fine.
  const focus = tiles[6];
  const size = (f: Area) => (f[2] - f[0]) * (f[3] - f[1]);
  const face = [...faces].sort((a, b) => size(b) - size(a))[0];
  const faceFocus =
    face && (face[2] - face[0]) * width >= 60
      ? detail(data, width, [
          Math.max(0, Math.floor(face[0] * width)),
          Math.max(0, Math.floor(face[1] * height)),
          Math.min(right, Math.floor(face[2] * width)),
          Math.min(bottom, Math.floor(face[3] * height)),
        ])
      : undefined;
  let total = 0,
    dark = 0,
    bright = 0;
  for (const v of data) {
    total += v;
    if (v < 16) dark++;
    if (v > 250) bright++;
  }
  const n = data.length;
  return {
    focus,
    faceFocus,
    mean: total / n,
    dark: dark / n,
    bright: bright / n,
  };
}

export type Scores = { technical: number; appeal: number };
export type Grade = { score?: number; problems: string[] };
const scale = (v: number, from: number, to: number) =>
  Math.max(0, Math.min(1, (v - from) / (to - from)));
// Cutoffs come from deliberately damaged copies. See docs/research/autoclassifier.md.
export function grade(m?: Measured, s?: Scores): Grade {
  const problems: string[] = [];
  if (m) {
    // Fog and other soft scenes have little detail too, so the model must agree.
    if (m.focus < 0.125 && (!s || s.technical < 0.6)) problems.push("Blurry");
    else if (m.faceFocus !== undefined && m.faceFocus < 0.09)
      problems.push("Face out of focus");
    if (m.mean < 40) problems.push("Too dark");
    if (m.bright > 0.15) problems.push("Too bright");
  }
  if (!problems.length && s && s.technical < 0.45) problems.push("Low quality");
  if (!s) return { problems };
  const score =
    50 * scale(s.technical, 0.3, 0.85) + 50 * scale(s.appeal, 3.8, 5.6);
  // The models barely notice a blurred face, so problems lower the score.
  return {
    score: Math.round(problems.length ? Math.max(0, score - 20) : score),
    problems,
  };
}

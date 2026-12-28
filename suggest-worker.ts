import {
  groupPeople,
  suggest,
  type Face,
  type Item,
  type Review,
} from "./suggest";
declare const self: Worker;
self.onmessage = (
  e: MessageEvent<{
    items: Item[];
    pool: string[];
    faces: Face[];
    review: Review;
  }>,
) => {
  const { items, pool, faces, review } = e.data;
  const people = groupPeople(faces, review),
    free = new Set(pool);
  self.postMessage({
    people,
    suggestions: suggest(
      items.filter((a) => free.has(a.id)),
      faces,
      people,
      review,
    ),
  });
};

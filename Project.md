# Family Photos — Photo Book Maker

## Purpose and scope

Turn a folder of roughly 600 family photos into an ordered set of print-ready book pages. The main workflow is to sort and group photos, refine each page, check facing pages, then export a ZIP of JPEGs. The user extracts the Google Photos download before opening the folder.

This document incorporates [Task.md](Task.md) and the follow-up decisions. Sections 1–4 describe the agreed product behavior. Sections 5–9 propose defaults and implementation details for the first build. Section 10 defines how to verify the result.

## 1. The book model

**One stack is one page.** A single photo starts in a stack of its own. Combining stacks reduces the page count. Pulling a photo out to stand alone adds a page if the source stack still contains photos.

- The order of stacks in the organizer determines page order throughout the app.
- The order of photos within a stack determines which photos appear on the page. Positions 1–6 are printable. All later photos are overflow.
- A stack can contain any number of photos and can have a name. Overflow stays with the page and never generates additional pages.
- Swapping a visible photo with an overflow photo changes their positions in the stack. The organizer, editor, preview and export all use that same order.
- Trash preserves originals. Empty spaces left in the organizer have no printed representation.

For example, a stack of eight photos A–H followed by a single photo I produces two JPEGs. Swapping C and H makes A, B, H, D, E and F the first page, with G and C in the sidebar. I remains the second page.

## 2. Organizing photos

The organizer opens as a vertically scrolling thumbnail grid. The number of columns adapts to the window width. New projects start in EXIF capture-date order. Once the user rearranges photos, reopening the project preserves that order.

| Gesture | Result |
| --- | --- |
| Click a stack | Expand it to reveal its ordered contents, including overflow. |
| Drag a single item between pages | Move it to that position as a page. |
| Drop a photo onto another photo | Combine them into one stack with the target first. |
| Drop onto an existing stack | Append the dragged photos to the target. |
| Drag a photo out of an expanded stack | Move it to another stack or make it a standalone page between items. |
| Drag a multi-selection between items | Create one new stack containing the selection. |
| Drag a multi-selection onto a stack | Append the selection to that stack. |
| Cmd-click a photo | Move it to trash and leave its position blank. |
| Choose Reflow | Remove blank positions and compact the grid. |
| Restore a trashed photo | Return it to its former position, shifting items as needed. |

The grid must distinguish rewrapping on window resize from compacting after trash. A blank position occupies a slot in reading order even when the column count changes.

## 3. Editing and previewing a page

Each page has a single-image treatment or a preset for two through six images. The editor shows the printable page and a separately scrollable strip of overflow thumbnails alongside it.

- Drag one placed photo onto another to swap their placements. Drag an overflow thumbnail onto a placed photo to exchange them.
- Drag a shared divider to resize adjacent image areas. Change the gap width independently using the page's border control. Turning it off makes images meet edge to edge. There is no outer margin.
- Scroll over a photo to zoom and crop within its frame.
- Add movable text anywhere on the page and choose from a small font collection.
- Review individual pages and facing-page spreads in book order. Changes to page order or contents must appear in preview immediately.

## 4. Project settings, history and output

A project is a local folder containing the originals, JSON state and rolling snapshots. A local Bun server supports a TypeScript and React frontend.

| Setting | Scope | Behavior |
| --- | --- | --- |
| Trim size | Project | 6 × 6, 7 × 7, 8 × 8 inches or custom dimensions |
| Bleed | Project | Extra inches on every edge, included in output dimensions |
| Image gaps | Page | On/off and width, applied only between images |
| Undo and redo | Open project session | Cmd+Z and Cmd+Shift+Z with no fixed action limit |
| Snapshots | Project folder | Retain the latest 20, taken roughly five minutes apart during editing |
| Export | Entire book | One 300 DPI JPEG per page in order, bundled in a ZIP |

## 5. Proposed interaction details

### Selection and dragging

Use a selection checkbox on each tile and Shift-click for a contiguous range. Keep Cmd-click dedicated to trash. A collapsed stack represents all its photos when selected. Its cover is the first printable photo. Show the optional name, total count and overflow count. Provide a separate Edit Page action so expanding a stack never opens the editor by accident.

Read selections in book order, then in stack order, regardless of click order. Count a photo selected through both a stack and its contents only once. Dragging a single intact page between pages preserves its identity and edits. A multi-selection dropped between pages creates a new page even if some selected items were whole stacks.

Show an insertion line between pages and a highlighted outline over an append target. Auto-scroll near the viewport edges. Escape or a drop outside a valid target cancels the operation. Reject drops onto the dragged selection. Allow reordering within an expanded stack so the user can change the first six directly.

When merging, keep the target page's name, text, gaps and compatible layout. A newly formed page starts with a default layout. If an operation would discard text or custom layouts from absorbed pages, show the affected pages before applying it. Undo restores the entire operation in one step.

### Trash and restoration

Cmd-click on a collapsed multi-photo stack's cover affects only the cover photo. Expose a labeled Trash action on individual thumbnails as well. Provide a trash view with thumbnails, original stack names where available and Restore controls.

- If a page still has photos, keep its grid tile and leave the hole inside the expanded stack. The first six remaining photos fill the page, promoting overflow as needed.
- If its last photo goes to trash, leave a hole in the main grid. Retain the page's identity and edits for restoration.
- Reflow removes holes at both levels. Keep the restore information for every trashed photo.
- On restore, fill the original hole if present. Otherwise insert before the nearest surviving successor, then fall back to after the nearest surviving predecessor, then the saved index clamped to the current list. Use the same rule for a missing page and for a photo within a page.
- If the source page disappeared, recreate it once and reuse it for subsequent restores. Preserve relative order when adjacent photos are restored in reverse order. Never duplicate a photo.

### Layout and crop behavior

Start with a full-page frame for one photo. Offer at least two choices for each larger count, including equal divisions and layouts that emphasize one image.

| Photos | Suggested presets |
| --- | --- |
| 2 | Side by side or top and bottom |
| 3 | Large left with two stacked right, or large top with two below |
| 4 | 2 × 2 grid or large top with three below |
| 5 | Two above three or large left with a 2 × 2 grid right |
| 6 | Three columns by two rows or two columns by three rows |

Represent a preset as nested horizontal and vertical splits. Each divider controls the ratio of one split. Clamp movement so every frame retains positive usable area after gaps. Use a white background for gaps. When the printable count changes, choose a matching preset and preserve text, gap settings and photo crop preferences. Keep the current layout when only overflow changes.

Fit each oriented image to cover its frame. Drag inside to pan and use a distinct drag handle to swap, avoiding conflicts between those gestures. Zoom around the pointer. Constrain pan and zoom so no empty edge appears. Store a normalized focal point and zoom relative to the minimum cover scale. These follow the photo through swaps. Recalculate the crop for its new frame and offer Reset Crop.

Use bundled fonts shared by preview and export. Support editing text content, font, size, color and position. Keep stack names as organizer labels unless the user adds them as page text.

### Print preview

Start with page 1 on the right, then pair 2–3, 4–5 and so on. Leave an unmatched side visually empty. Never export placeholder pages. Show trim guides and allow toggling between trimmed and full-bleed previews. Warn about text crossing the trim line and photos that require upscaling at the chosen crop.

## 6. Proposed storage and project lifecycle

Open the extracted folder by path in the local app. Bind the server to loopback and restrict file operations to the opened project. Keep generated files in a dedicated directory excluded from photo discovery.

```text
My Book/
  Vacation/                 original photos and any sidecars
  Family/                   other original photos
  .photobook/
    project.json            current editable state
    snapshots/              timestamped JSON revisions
    thumbnails/             disposable preview cache
```

Scan subfolders on first open. Start with JPEG and PNG support. Inventory HEIC and other unsupported files explicitly so the user knows what was skipped. Check a representative Google Photos folder before settling the decoder list. Never rename, rewrite or delete originals.

Sort ascending by EXIF capture time, then use matching Google Photos capture metadata or file modification time for missing dates. Use relative path to break ties. Apply orientation consistently at thumbnail, editor and export resolutions. Reopening loads saved state. An explicit rescan can append newly discovered photos in chronological order without disturbing existing edits. Flag missing originals in place.

### JSON state

| Record | Essential fields |
| --- | --- |
| Project | Schema version, revision, trim width and height, bleed, ordered page positions |
| Photo | Stable ID, relative source path, dimensions, orientation, capture time and source, focal point and zoom |
| Page | Stable ID, optional name, ordered photo positions, preset and split ratios, gap settings, text layers |
| Text layer | ID, content, font ID, point size, color, normalized position and stacking order |
| Trash entry | Photo ID, page ID, original positions, neighboring IDs, removal order and any retained page edits |

A position holds an ID or a removable hole linked to a trash entry. Derive printable pages and frame assignments from occupied positions. Keep each photo in exactly one live stack or in trash. Validate references and schema version before saving or loading. Store paths relative to the project so the folder can move as a unit.

## 7. Proposed saving and recovery

- Commit each completed gesture as one reversible action. Group continuous wheel events and text typing into logical edits. Keep forward and inverse changes in session memory without copying image bytes. A new edit after undo clears redo.
- Autosave completed edits, including undo and redo. Serialize writes by revision and replace the current JSON atomically via a temporary file. Show saving, saved and failed states. Keep unsaved changes available for retry.
- Snapshot the latest saved revision about every five minutes when changes exist. Rotate older snapshots only after a successful write. Snapshots contain editing state and depend on the originals remaining available.
- Let the user inspect a snapshot's timestamp and page count before restoring it. Save the current state first and make restoration undoable. Closing or reloading the app starts a fresh undo session.
- If current JSON is unreadable, offer recovery from snapshots without overwriting the damaged file. Reject stale writes from a second tab.

## 8. Proposed rendering and export

Share one geometry calculation between the React preview and Bun export renderer. Work in physical page units, then scale to screen or print pixels. Lay out the composition inside the trim rectangle. Extend only the outside edges of perimeter frames into the bleed. Calculate cover crops against those extended frames so trimming the export matches the preview.

```text
pixel width  = round((trim width  + 2 × bleed) × 300)
pixel height = round((trim height + 2 × bleed) × 300)
```

An 8 × 8 inch page with 0.125 inches of bleed on each side produces **2475 × 2475 pixels**. The same page with zero bleed produces 2400 × 2400 pixels. Round shared boundaries consistently to avoid seams.

Freeze one book revision for the export. Check printable originals and fonts before rendering. Report missing or unreadable inputs by page and filename. Never silently omit a page. Render from full-resolution sources, embed 300 DPI density metadata and encode high-quality sRGB JPEGs. Use zero-padded names starting at `001.jpg`, increasing the padding for books over 999 pages.

Generate thumbnails in a bounded queue, prioritize visible tiles and virtualize the grid. Render export pages with bounded concurrency and stream the ZIP to avoid holding hundreds of decoded photos in memory. Show progress and allow cancellation. Offer the completed archive only after all pages succeed.

## 9. Suggested build sequence

1. **Project foundation.** Open a folder, inspect real input formats, index photos, cache thumbnails and persist a versioned project. Verify orientation, date sorting and reopening.
2. **Organizer and history.** Implement stack operations, selection, trash, restore and reflow as reversible state changes. Add autosave and snapshots before extensive manual sorting.
3. **Page editor.** Build shared layout geometry, presets, dividers, gaps, swaps, overflow, crop controls and text. Compare a sample rendered JPEG with the editor early.
4. **Book preview and export.** Add spread navigation, print checks, full-resolution rendering and ZIP delivery.
5. **End-to-end verification.** Exercise a roughly 600-photo folder, recovery scenarios and printed dimensions. Record performance and memory behavior on the target computer.

## 10. Acceptance checklist

- [ ] Open about 600 extracted photos. The grid remains usable while thumbnails load. Resize the window and verify reading order. Reopen after manual sorting and verify the saved order.
- [ ] Select nonadjacent photos in reverse click order. Drop between pages, then onto another stack. Verify grouping, order, names and page counts. Undo each drag in one step.
- [ ] Expand an eight-photo stack. Swap positions 3 and 8, reorder within the stack and extract one photo. Confirm the first six agree across all views and export.
- [ ] Trash adjacent standalone photos and members of a named stack. Verify holes survive resize and reopening. Restore before and after Reflow, including reverse-order restores and restoration of a completely trashed page.
- [ ] Exercise every preset, drag dividers to their limits, toggle gaps and verify there is no outer margin. Pan and zoom portrait and landscape photos, swap them and check for exposed background.
- [ ] Add text, change page size and inspect the trim guide. Compare text placement, crop and gaps in preview and the decoded JPEG.
- [ ] Check one-, two-, three- and four-page books for correct spread pairing and exact JPEG counts.
- [ ] Undo back to the beginning of a long session, redo, then branch with a new edit. Verify redo clears. Reopen and verify the latest state persists with fresh session history.
- [ ] Simulate more than 20 snapshot intervals with edits. Restore an older revision, undo the restore and test recovery from damaged JSON.
- [ ] Export square and rectangular books with and without bleed. Verify filenames, dimensions, density metadata and page order. Confirm trash, holes, overflow and guides never print.
- [ ] Test a missing printable original, a failed save and a canceled export. Verify clear recovery actions and compare original file hashes before and after the workflow.

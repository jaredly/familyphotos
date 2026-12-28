# Folio

A local photo book editor built with Bun, React and TypeScript. See [Project.md](Project.md) for the design.

## Run locally

Install Bun, then run these commands from this directory.

```sh
bun install
bun start
```

Open [Folio](http://127.0.0.1:3210) in a desktop browser. Keep the server running while editing. To use another port, run `PORT=3211 bun start`. Restart the server after code changes to rebuild the frontend.

Choose the extracted photo folder or paste its absolute path. Folio scans subfolders and creates a hidden `.photobook` folder for its JSON state, snapshots and thumbnail cache. Choose a dedicated writable folder. JPEG, PNG and WebP files are supported. The browser remembers the folder path and reopens the project on reload. Close the book from Settings to forget the path. Check Settings for skipped or missing files. Use **Rescan folder** to append new photos.

## Make a book

1. **Organize** starts with a page per photo. Drag onto the center of another tile to combine pages. Drop at a tile's edge to reorder. Cmd-click or press X while hovering to toggle selection. Shift-click selects a range. Escape clears the selection. Move the zoom slider fully left for a gapless grid without titles. Drag selected photos together to make a new page or append them to an existing one.
2. Click the layers badge to expand a stack, reorder its photos or drag one to the grid. Click a title to rename it, then click away or press Escape to save. Hold V over a page or individual photo for a full-screen preview. Backspace sends the hovered photo to Trash. On a collapsed stack it trashes only the first photo. Reflow compacts empty positions. Restore works before and after Reflow.
3. Open **Settings** to set trim size and bleed in inches. The initial size is 8 × 8 inches with zero bleed. Check the printer's requirements before laying out pages.
4. Click a page image to edit it. Choose a layout, drag dividers, adjust gaps and add text. Drag the image to pan, scroll to zoom and drag its move icon to swap. Zoom out to fit the entire photo with centered space matching the page background. The right pane lists every photo in stack order. Drag a thumbnail onto a frame to swap. **Remove from stack** moves a photo to its own page directly after this stack. **Trash** sends it to the project trash.
   - Click the stack title to rename it. Hover between thumbnails and choose **Split stack** to move everything below the divider onto the next page. The original keeps its name and text. The new page inherits the background and gap settings.
   - Right-click a placed image to rotate it by 90°, remove it from the stack or move it to Trash. The sidebar rotation button also works for overflow photos.
   - Three-photo pages offer equal horizontal and vertical thirds. Stacks default to six visible photos. Choose **9 slots** from seven photos or **12 slots** from ten. Empty slots show the page background. Photos beyond the selected capacity stay in overflow.
   - Choose a page background for gaps and uncovered areas. Text snaps to each axis of the page center and the center of the photo frame under it. Dividers snap to page thirds, the midpoint and parallel dividers in other sections. Hold Option (Alt) while dragging to bypass snapping. Each text layer can have an outline or shadow in its own palette color.
5. **Organize → Spreads** pairs consecutive pages, starting with a blank left side. Drag a page onto another to swap them, or into a blank or the new spread to leave its old side blank. Drag the numbered handle to move both sides together. **Reflow** closes holes and pairs the pages again. Changing **Start on** also reflows the book. Return to **Pages** to work with stacks. Switching views keeps your spreads.
   - **Preview** follows the saved spreads. Every blank side exports as a white JPEG, including the first and last if empty. Before you enable Spreads, Preview shows the first page on the right without adding blank JPEGs. Toggle single-page view or show bleed to inspect the edges. Dashed trim guides and stack names do not print.
6. Use **Export → Prepare ZIP**, then **Save Photo Book.zip**. Leave the tab open during rendering. The browser draws each page using the original files and bundled fonts. Bun encodes 300 DPI JPEGs to temporary storage and streams the ordered ZIP. Allow disk space for both the rendered pages and download.

## Auto classified

Open **Auto classified** for suggested stacks of 2–9 unstacked photos. An unstacked photo is one on a page of its own. Before analysis, suggestions use only the time photos were taken. Choose **Analyze** for more:

- **Moments and places** compares photos with Apple Vision and reads their GPS location. Needs macOS and the Xcode Command Line Tools.
- **People** finds and groups faces. Needs [uv](https://docs.astral.sh/uv). The first run downloads InsightFace and its `buffalo_l` model, about 290 MB, licensed for non-commercial use only.
- **Photo quality** grades each photo from 0 to 100, at about 0.15 seconds per photo. Needs uv. The first run downloads two TOPIQ models, about 475 MB, and their Python packages, about 1.4 GB on disk. They are licensed for non-commercial use only.
- **Themes and titles** describes each photo with Ollama, at about 2 seconds per photo. Run `ollama pull gemma4:e4b` first.

Every photo starts included, shown by a border. Click a photo's checkbox to leave it out. Edit the title if you like, then choose **Stack**. Click a photo to view it large. There, the left and right arrow keys move through the suggestion, X leaves the photo out or includes it again, and Backspace trashes or restores it. Escape closes the view.

Stacked photos leave the other suggestions. Undo puts them back. **Dismiss** hides a suggestion until you restore dismissed ones.

Under **People**, add names, click a wrong face to remove it, or choose **Merge people** and select every group that shows the same person. **Delete face data** removes faces and names for this book.

**Low quality** lists photos that are blurry, too dark, too bright, have an out-of-focus face or score badly overall, worst first. You can also show the lowest 10% or 25%. Click photos to mark them, then choose **Trash**. Undo and the project trash both bring them back. Nothing starts marked. **Mark all** marks the whole list. **Hide unmarked** takes reviewed photos off the list. Dark photos taken at night can be listed by mistake.

In **Organize**, expand a stack to see each photo's score. **Best first** sorts the stack by score. Scores never change what a suggestion includes.

Analysis runs on this computer. You can stop it and continue later, and only new or changed photos are analyzed again. Results are saved in `.photobook/analysis`. `review.json` there holds your names, corrections, dismissals and hidden photos. The other files can be recreated. Snapshots don't include this folder, and it contains face data, so remember it when sharing the project folder. See the [research note](docs/research/autoclassifier.md) for how it works.

## Saving and recovery

Use Cmd+Z and Cmd+Shift+Z for undo and redo. History lasts until closing or reloading the project and has no fixed action limit. Wait for Saved before leaving. Use a single editing tab per project. Stale writes are rejected if another tab has changed the file.

The clock icon opens snapshots. The server checks for changes roughly every five minutes and keeps up to 20 versions. Restoring a snapshot saves the current version first. If the main JSON is damaged, reopening offers recovery from snapshots with a backup of the damaged file.

Back up the entire folder including hidden files. Snapshots depend on the originals. Keep their relative paths intact. Only the thumbnails directory is fully disposable. See **Auto classified** for the analysis directory.

## Verification

- `bun run check` checks TypeScript.
- `bun test` runs model, layout, storage, grouping and photo quality tests with temporary fixtures.
- `bun verify-export.ts` checks the running server's ZIP and JPEG metadata using generated pages. Requires the unzip command.

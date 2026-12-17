Photo Book Making Software

- I'll download a zip file of a ton of google photos (like 600 or so)
- I want to view them all as thumbnails on a reflowing grid (vertical scroll)
- default arrangement is sorted by EXIF date
- I can drag & drop to reorder
- I want to be able to make 'stacks' of photos, and optionally give a stack a name
- clicking a stack expands it, and I can drag photos out of a stack
- cmd-clicking a photo puts it in the trash
- the spot where it was becomes blank (don't reflow until I click a button like "reflow")
- untrashing a photo puts it back where it was in the list, reflowing if necessary

Per-projet settings:
- edge bleed (inches)
- page size in inches (i.e. 6x6, 7x7, 8x8, custom)

For editing an individual page (stack):
- have some preset multi-page layouts (2/3/4/5/6 images on a page)
- allow drag-to-swap two images' placements
- allow dragging the border between two images
- allow scroll-to-zoom on an individual image, essentially cropping it
- allow placing text anywhere on the page (pick from a few fonts)
- have a per-page setting for border (yes/no/width)

Export:
- 300dpi jpg images as a .zip, in order

Technology:
- local webserver (Bun)
- a project is a folder with
    - state persisted as a json file
    - all the images
    - save rolling snapshots of changes made for easy reverting (20 snapshots, taken every 5 minutes or so)
- frontend: typescript/react

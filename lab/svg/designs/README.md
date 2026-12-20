# SVG designs

Plain, static `.svg` files. No litmd, no fences, no build step.

## Viewer & nudger

[Open the live preview](/lab/svg/designs/). It re-fetches the `.svg` twice a
second and swaps in the new image when the text changes.

[Open the nudger](/lab/svg/designs/edit.html) to move pieces around:

- Click a piece to select it (nearest `id` group, or the top-level shape).
  Alt+click picks the exact shape under the pointer.
- **Arrow keys** nudge 1 unit (`Shift` = 10 units); **drag** moves freely.
- **Ctrl+Z / Ctrl+Shift+Z** undo and redo.
- **Save** (or Ctrl+S) posts the file back to `lab/svg/designs/`; the viewer
  picks it up automatically. **Download** makes a local copy.

Both pages take `?file=name.svg` and read the folder listing in the design box.
That listing and the save-back endpoint (`/__svg/list`, `/__svg/save`) are
**local authoring endpoints the reflector does not currently expose** — the
reflector is app-agnostic, so the box falls back to typing the filename and
Save falls back to a download.

## Convention

- One design per `.svg` file.
- Keep each file self-contained (no external CSS / fonts) so it renders the
  same in the `<img>` preview and when opened directly.
- Archive iterations by copying, not editing history: `foo-v1.svg`,
  `foo-v2.svg`. `current.svg` is the scratch file.

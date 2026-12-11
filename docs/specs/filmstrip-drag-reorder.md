# Filmstrip drag-and-drop reorder

## Goal

Reorder images in the editor filmstrip by dragging a thumbnail to a new spot.

## Requirements

1. Press on a thumbnail and drag sideways more than 5 px → drag starts. Less → plain click (shows image), as today.
2. While dragging: dragged thumbnail dims; an accent bar marks the drop gap (before/after the thumbnail under the pointer, split at its centre).
3. Release → image moves to that gap. Same spot → no change.
4. Shown image stays shown after the move, wherever it lands (same as Move to front / end). Its history and unsaved mark stay.
5. New order = Save All numbering and `thumb-N` / "Image N" labels.
6. Esc during drag, or pointer cancel → drag cancelled, order unchanged.
7. Click after a drag does not switch image.
8. Pointer near strip's left/right edge while dragging → strip scrolls that way (many images).
9. Pointer events, not HTML5 drag-and-drop: Tauri's default file-drop handler on Windows blocks HTML5 DnD in WebView2.
10. `ImageSet.moveTo(from, to)` public; Move to front / end use it.

## Acceptance checks

- `npm test` (vitest): `images.test.ts` new cases for `moveTo` (middle move, shown image follows, out-of-range and same index → false) pass; existing pass.
- `npx playwright test tests/editor.spec.ts`: new test drags `thumb-1` past `thumb-3` → names reorder, shown image stays current, position label right; Esc mid-drag → no change. Existing filmstrip tests pass.
- `npx tsc --noEmit` clean.

## Out of scope

- Keyboard reorder (menu already has Move to front / end).
- Dragging images in from Explorer, or out of the editor.
- Multi-select drag.
- Tauri/Rust side changes.

## Open questions

- None.

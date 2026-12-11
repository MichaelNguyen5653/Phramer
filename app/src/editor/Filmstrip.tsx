// The strip under the image: a thumbnail per image (15.0.0's filmstrip,
// numbered from 1, marked when not saved) with its file name under it, and
// what acts on the set: Save All and Remove Image. A double-click on a name
// edits it in place; a right-click on an image opens its menu (Rename, Move
// to front, Move to end, Convert to…). Dragging a thumbnail sideways moves
// the image to another place in the strip. Pointer events, not HTML5 drag
// and drop: Tauri's file-drop handler on Windows keeps the webview from
// seeing HTML5 drags.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { FORMATS, FORMATS_HINT, formatOf, type Format } from "../formats";
import { FORBIDDEN_HINT, fileName, hasForbidden, parseName, withoutForbidden, type Doc, type Page } from "./images";
import { Icon } from "./Icon";
import { Menu, type MenuItem } from "./Menu";

export interface FilmstripProps<D extends Doc> {
  pages: readonly Page<D>[];
  current: number;
  savingAll: boolean;
  onShow(index: number): void;
  onSaveAll(): void;
  onRemove(): void;
  /** Before a name is edited or the menu opens: text typed on the image is
   * placed, so the keys reach the strip. */
  onBeforeEdit(): void;
  onRename(index: number, typed: string): void;
  onMoveToFront(index: number): void;
  onMoveToEnd(index: number): void;
  /** A drag: the image at `from` ends up at `to`. */
  onMove(from: number, to: number): void;
  onConvert(index: number, format: Format): void;
}

/** How long the hint about a refused character stays. */
const HINT_MS = 2500;
/** How far the pointer moves sideways before a press becomes a drag. */
const DRAG_PX = 5;
/** Near this close to an end of the strip, a drag scrolls it. */
const EDGE_PX = 32;
/** How far it scrolls per pointer move there. */
const SCROLL_PX = 16;

/** A press on a thumbnail, and once it moved far enough, a drag. */
interface Press {
  pointerId: number;
  id: number;
  startX: number;
  /** The gap it would land in (0 = before the first image), once dragging. */
  gap: number | null;
}
/** The menu's Convert to… items: `convert-<format>`. */
const CONVERT = "convert-";

export function Filmstrip<D extends Doc>(props: FilmstripProps<D>) {
  const { pages, onBeforeEdit } = props;
  /** The image (by id) whose name is being edited. */
  const [editing, setEditing] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ id: number; at: { left: number; top: number } } | null>(null);
  const thumbs = useRef(new Map<number, HTMLButtonElement>());
  /** The image whose thumbnail takes the focus once the strip has drawn. */
  const refocus = useRef<number | null>(null);
  const strip = useRef<HTMLOListElement>(null);
  const press = useRef<Press | null>(null);
  /** What the strip draws of a drag: the image dragged (by id) and the gap. */
  const [drag, setDrag] = useState<{ id: number; gap: number } | null>(null);
  /** A drag just ended: the click that follows does not show the image. */
  const dragged = useRef(false);

  const endDrag = useCallback(() => {
    press.current = null;
    setDrag(null);
  }, []);

  // Esc while dragging: the drag is cancelled, and the editor does not see it
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dragged.current = true;
      endDrag();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging, endDrag]);

  /** The gap under `x`: how many thumbnails have their middle left of it. */
  const gapAt = (x: number) =>
    pages.filter((page) => {
      const box = thumbs.current.get(page.id)?.getBoundingClientRect();
      return box !== undefined && box.left + box.width / 2 < x;
    }).length;

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, page: Page<D>) => {
    if (event.button !== 0 || pages.length < 2) return;
    dragged.current = false;
    press.current = { pointerId: event.pointerId, id: page.id, startX: event.clientX, gap: null };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const held = press.current;
    if (!held || held.pointerId !== event.pointerId) return;
    // Released off the thumbnail before it became a drag: the press is over
    if ((event.buttons & 1) === 0) {
      endDrag();
      return;
    }
    if (held.gap === null) {
      if (Math.abs(event.clientX - held.startX) <= DRAG_PX) return;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    // Near an end of the strip: it scrolls that way
    const list = strip.current;
    if (list) {
      const box = list.getBoundingClientRect();
      if (event.clientX < box.left + EDGE_PX) list.scrollLeft -= SCROLL_PX;
      else if (event.clientX > box.right - EDGE_PX) list.scrollLeft += SCROLL_PX;
    }
    held.gap = gapAt(event.clientX);
    setDrag({ id: held.id, gap: held.gap });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const held = press.current;
    if (!held || held.pointerId !== event.pointerId) return;
    endDrag();
    if (held.gap === null) return;
    dragged.current = true;
    // Where the image is now: the strip can change under a drag
    const from = pages.findIndex((page) => page.id === held.id);
    if (from < 0) return;
    // A gap after the image counts one less once it is taken out
    const to = held.gap > from ? held.gap - 1 : held.gap;
    if (to === from) return;
    refocus.current = held.id;
    props.onMove(from, to);
  };

  useLayoutEffect(() => {
    if (refocus.current === null) return;
    thumbs.current.get(refocus.current)?.focus();
    refocus.current = null;
  });

  const rename = useCallback(
    (id: number) => {
      onBeforeEdit();
      setEditing(id);
    },
    [onBeforeEdit],
  );

  const openMenu = (event: ReactMouseEvent, page: Page<D>) => {
    event.preventDefault();
    onBeforeEdit();
    let at = { left: event.clientX, top: event.clientY };
    // From the keyboard (the Menu key, Shift+F10): under the thumbnail
    if (at.left === 0 && at.top === 0) {
      const box = thumbs.current.get(page.id)?.getBoundingClientRect();
      if (box) at = { left: box.left, top: box.bottom };
    }
    setMenu({ id: page.id, at });
  };

  const closeMenu = useCallback((restore: boolean) => {
    setMenu((open) => {
      if (open && restore) refocus.current = open.id;
      return null;
    });
  }, []);

  const pick = (id: string) => {
    if (!menu) return;
    const index = pages.findIndex((page) => page.id === menu.id);
    setMenu(null);
    if (index < 0) return;
    if (id === "rename") {
      rename(menu.id);
      return;
    }
    refocus.current = menu.id;
    if (id === "front") props.onMoveToFront(index);
    if (id === "end") props.onMoveToEnd(index);
    const format = id.startsWith(CONVERT) ? formatOf(id.slice(CONVERT.length)) : null;
    if (format) props.onConvert(index, format);
  };

  const dragFrom = drag ? pages.findIndex((page) => page.id === drag.id) : -1;
  const menuIndex = menu ? pages.findIndex((page) => page.id === menu.id) : -1;
  const menuFormat = pages[menuIndex]?.format;
  const items: MenuItem[] = [
    { id: "rename", label: "Rename" },
    { id: "front", label: "Move to front", disabled: menuIndex <= 0 },
    { id: "end", label: "Move to end", disabled: menuIndex === pages.length - 1 },
    // The current format is marked and cannot be picked
    ...FORMATS.map((format) => ({
      id: `${CONVERT}${format.id}`,
      label: format.label,
      group: "Convert to…",
      checked: format.id === menuFormat,
      disabled: format.id === menuFormat,
    })),
  ];

  return (
    <section className="filmstrip" aria-label="Images" data-testid="filmstrip">
      <div className="filmstrip-actions">
        <button
          type="button"
          className="text-button"
          title="Save every image in this session to one folder"
          disabled={props.savingAll}
          data-testid="save-all"
          onClick={props.onSaveAll}
        >
          <Icon name="folder-down" />
          Save All
        </button>
        <button
          type="button"
          className="text-button"
          title="Remove the current image from this editor session"
          data-testid="remove-image"
          onClick={props.onRemove}
        >
          <Icon name="trash-2" />
          Remove Image
        </button>
      </div>
      <ol className="thumbs" ref={strip}>
        {pages.map((page, index) => {
          const unsaved = page.doc.dirty;
          const file = fileName(page);
          // The bar marks the gap the image would land in; none where it is
          const moves = drag !== null && drag.gap !== dragFrom && drag.gap !== dragFrom + 1;
          const classes = [
            dragFrom === index && "dragging",
            moves && drag.gap === index && "drop-before",
            moves && drag.gap === pages.length && index === pages.length - 1 && "drop-after",
          ].filter(Boolean);
          return (
            <li
              key={page.id}
              className={classes.length > 0 ? classes.join(" ") : undefined}
              onContextMenu={(event) => openMenu(event, page)}
            >
              <button
                ref={(button) => {
                  if (button) thumbs.current.set(page.id, button);
                  else thumbs.current.delete(page.id);
                }}
                type="button"
                className={`thumb${index === props.current ? " active" : ""}`}
                aria-current={index === props.current}
                aria-label={`Image ${index + 1}, ${file}${unsaved ? ", not saved" : ""}`}
                title={`Image ${index + 1}${unsaved ? " (not saved)" : ""}`}
                data-testid={`thumb-${index + 1}`}
                onPointerDown={(event) => onPointerDown(event, page)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={endDrag}
                onClick={(event) => {
                  // The click a drag ends with; one from the keys (detail 0)
                  // is never that
                  const afterDrag = dragged.current && event.detail !== 0;
                  dragged.current = false;
                  if (afterDrag) return;
                  props.onShow(index);
                }}
              >
                {page.thumbnail && <img src={page.thumbnail} alt="" draggable={false} />}
                <span className="thumb-number">{index + 1}</span>
                {unsaved && <span className="thumb-unsaved" data-testid="unsaved" aria-hidden="true" />}
              </button>
              {editing === page.id ? (
                <NameField
                  name={page.name}
                  format={page.format}
                  onDone={(typed, restore) => {
                    setEditing(null);
                    if (typed !== null) props.onRename(index, typed);
                    if (restore) refocus.current = page.id;
                  }}
                />
              ) : (
                <span
                  className={`thumb-name${index === props.current ? " active" : ""}`}
                  title={file}
                  data-testid={`name-${index + 1}`}
                  onClick={() => props.onShow(index)}
                  onDoubleClick={() => rename(page.id)}
                >
                  {/* A long name is cut short; its extension always shows */}
                  <span className="thumb-stem">{page.name}</span>
                  <span className="thumb-ext">.{page.format}</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {menu && <Menu label="Image" items={items} at={menu.at} onPick={pick} onClose={closeMenu} />}
    </section>
  );
}

interface NameFieldProps {
  name: string;
  format: Format;
  /** `typed`: what to rename to, or `null` when cancelled. `restore`: a key
   * ended it, so the focus goes back to the thumbnail. */
  onDone(typed: string | null, restore: boolean): void;
}

/** A name edited in place, with its extension: Enter or leaving keeps it,
 * Esc puts it back. Characters a file name cannot hold are refused as
 * typed, and the extension of a format Phramer does not save when it is
 * kept, each with a hint. */
function NameField({ name, format, onDone }: NameFieldProps) {
  const [draft, setDraft] = useState(`${name}.${format}`);
  const [hint, setHint] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const timer = useRef<number | null>(null);

  // The name is selected, not its extension, as Explorer does
  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.setSelectionRange(0, name.length);
  }, [name]);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const finish = (typed: string | null, restore: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(typed, restore);
  };
  const refuse = (text: string) => {
    setHint(text);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHint(null), HINT_MS);
  };
  /** `.tif` and the like: not kept, and said why. */
  const refusedFormat = (typed: string) => "refused" in parseName(typed);

  return (
    <>
      <input
        ref={ref}
        className="thumb-name-input"
        aria-label="Image name"
        spellCheck={false}
        value={draft}
        data-testid="name-input"
        onChange={(event) => {
          // Pasted text: what a name can hold of it
          const typed = event.target.value;
          if (hasForbidden(typed)) refuse(FORBIDDEN_HINT);
          setDraft(withoutForbidden(typed));
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            // A format Phramer does not save: the field stays open
            if (refusedFormat(draft)) refuse(FORMATS_HINT);
            else finish(draft, true);
          } else if (event.key === "Escape") finish(null, true);
          else if (event.key.length === 1 && hasForbidden(event.key)) refuse(FORBIDDEN_HINT);
          else return;
          // Not typed, and not seen by the editor's keys
          event.preventDefault();
          event.stopPropagation();
        }}
        // Leaving with a refused format keeps the name as it was
        onBlur={() => finish(refusedFormat(draft) ? null : draft, false)}
      />
      {hint && (
        <span className="name-hint" role="status" data-testid="name-hint">
          {hint}
        </span>
      )}
    </>
  );
}

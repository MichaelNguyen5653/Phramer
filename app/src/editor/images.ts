// The images of one editor window: 15.0.0's editor session. Each image has
// its own document (undo history, unsaved state), name and format; one is
// shown at a time and the filmstrip shows them all, in the order Save All
// numbers them.
// The UI reads it and calls in.

import { formatOf, type Format } from "../formats";
import type { View } from "./zoom";

/** What the set needs of an image's document (`EditorController`). */
export interface Doc {
  dirty: boolean;
  /** Places text still being typed. */
  commitText(): void;
  markSaved(): void;
  /** Frees what the document holds; it is not used again. */
  dispose(): void;
}

export interface Page<D extends Doc> {
  readonly id: number;
  readonly doc: D;
  /** What it is saved as, without the extension: the filename pattern as
   * it joined, until it is renamed. */
  name: string;
  /** What Save, Save As and Save All write it as. The pixels stay at full
   * quality in the editor; the format applies when it is saved. */
  format: Format;
  /** The view it was left at, and the image (session) that view is of. */
  view?: { view: View; of: unknown };
  /** A small picture of it for the filmstrip (a data URL). */
  thumbnail?: string;
}

export class ImageSet<D extends Doc> {
  private pages: Page<D>[] = [];
  private shown = 0;
  private nextId = 0;
  private listeners = new Set<() => void>();
  private version = 0;

  constructor(first: D, name: string, format: Format = "png") {
    this.pages.push({ id: this.nextId++, doc: first, name, format });
  }

  // --- Change notification (useSyncExternalStore) ----------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  changed(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  // --- Reading ------------------------------------------------------------------

  get list(): readonly Page<D>[] {
    return this.pages;
  }

  get count(): number {
    return this.pages.length;
  }

  /** The index of the image shown. */
  get position(): number {
    return this.shown;
  }

  get current(): Page<D> {
    return this.pages[this.shown];
  }

  /** The images with changes that are not saved, numbered from 1. */
  unsaved(): number[] {
    return this.pages.flatMap((page, index) => (page.doc.dirty ? [index + 1] : []));
  }

  // --- Changing -----------------------------------------------------------------

  /** A new image, at the end, shown (15.0.0: a capture joins the session). */
  add(doc: D, name: string, format: Format = "png"): Page<D> {
    const page = { id: this.nextId++, doc, name, format };
    this.pages.push(page);
    this.show(this.pages.length - 1);
    this.changed();
    return page;
  }

  /** Shows the image at `index`. Leaving an image places its typed text. */
  show(index: number): boolean {
    if (index < 0 || index >= this.pages.length) return false;
    if (index !== this.shown) this.current.doc.commitText();
    this.shown = index;
    this.changed();
    return true;
  }

  /** Removes the image at `index`; the one after it (or the new last one)
   * is shown. The last image is never removed: the window closes instead. */
  remove(index = this.shown): boolean {
    if (this.pages.length <= 1 || index < 0 || index >= this.pages.length) return false;
    const [removed] = this.pages.splice(index, 1);
    removed.doc.dispose();
    if (index < this.shown || this.shown >= this.pages.length) this.shown--;
    this.shown = Math.max(0, Math.min(this.shown, this.pages.length - 1));
    this.changed();
    return true;
  }

  /** Renames the image at `index` (see `parseName` and `cleanName`): an
   * extension of a format Phramer saves converts it to that format; one
   * of another image format is refused. False when nothing changed. */
  rename(index: number, typed: string): boolean {
    const page = this.pages[index];
    if (!page) return false;
    const parsed = parseName(typed);
    if ("refused" in parsed) return false;
    const name = cleanName(parsed.name, page.name);
    const converted = parsed.format !== undefined && this.convert(page, parsed.format);
    if (name === page.name) return converted;
    page.name = name;
    this.changed();
    return true;
  }

  /** Converts the image at `index`: what Save writes changes, so it counts
   * as a change not saved yet. False when it is that format already. */
  setFormat(index: number, format: Format): boolean {
    const page = this.pages[index];
    return page ? this.convert(page, format) : false;
  }

  private convert(page: Page<D>, format: Format): boolean {
    if (page.format === format) return false;
    page.format = format;
    page.doc.dirty = true;
    this.changed();
    return true;
  }

  /** Moves the image at `index` to the front of the strip. */
  moveToFront(index: number): boolean {
    return this.moveTo(index, 0);
  }

  /** Moves the image at `index` to the end of the strip. */
  moveToEnd(index: number): boolean {
    return this.moveTo(index, this.pages.length - 1);
  }

  /** Moves the image at `from` so it ends up at `to` (a filmstrip drag).
   * The image shown stays shown, wherever it ends up. False when nothing
   * moved. */
  moveTo(from: number, to: number): boolean {
    const count = this.pages.length;
    if (from < 0 || from >= count || to < 0 || to >= count || from === to) return false;
    const shown = this.current;
    const [page] = this.pages.splice(from, 1);
    this.pages.splice(to, 0, page);
    this.shown = this.pages.indexOf(shown);
    this.changed();
    return true;
  }

  setThumbnail(page: Page<D>, thumbnail: string): void {
    if (page.thumbnail === thumbnail) return;
    page.thumbnail = thumbnail;
    this.changed();
  }

  /** Save All: every image in strip order, numbered from 1, with its name
   * and in its format. The ones `save` wrote are saved; returns how many
   * that was. */
  async saveAll(save: (doc: D, number: number, name: string, format: Format) => Promise<boolean>): Promise<number> {
    let written = 0;
    for (const [index, page] of [...this.pages].entries()) {
      page.doc.commitText();
      if (await save(page.doc, index + 1, page.name, page.format)) {
        page.doc.markSaved();
        written++;
      }
    }
    this.changed();
    return written;
  }
}

/** Characters Windows refuses in a file name; control characters too. */
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/;

/** What the rename field says when one of them is typed. */
export const FORBIDDEN_HINT = 'A name cannot contain \\ / : * ? " < > |';

/** Whether `text` holds a character a file name cannot. */
export function hasForbidden(text: string): boolean {
  return FORBIDDEN.test(text);
}

/** `text` without the characters a file name cannot hold. */
export function withoutForbidden(text: string): string {
  return text.replace(new RegExp(FORBIDDEN, "g"), "");
}

/** A typed name as it is kept: without forbidden characters and without
 * trailing dots and spaces (Windows drops them); `previous` when nothing
 * is left. */
export function cleanName(typed: string, previous: string): string {
  const name = withoutForbidden(typed).replace(/[. ]+$/, "");
  return name.trim() === "" ? previous : name;
}

/** Image and document formats Phramer does not save: such an extension on
 * a typed name is an attempt at a format, refused with `FORMATS_HINT`.
 * Any other last part after a dot (`v1.2`, `notes.final`) is part of the
 * name. */
const OTHER_FORMATS = new Set([
  "avif", "cur", "dds", "dng", "emf", "eps", "exr", "gif", "hdr", "heic", "heif", "icns", "ico", "jfif",
  "jp2", "jxl", "jxr", "pbm", "pcx", "pgm", "pnm", "ppm", "psd", "raw", "svg", "tga", "tif", "tiff",
  "wbmp", "wdp", "wmf", "xbm", "xcf", "xpm", "xps",
]);

/** A typed name split into the name and a format to convert to (its
 * extension, any case: `.png .jpg .jpeg .bmp .webp .pdf`), or what was
 * refused: the extension of another image format. */
export type ParsedName = { name: string; format?: Format } | { refused: string };

export function parseName(typed: string): ParsedName {
  const trimmed = withoutForbidden(typed).replace(/[. ]+$/, "");
  const dot = trimmed.lastIndexOf(".");
  if (dot < 0) return { name: trimmed };
  const extension = trimmed.slice(dot + 1);
  const format = formatOf(extension);
  if (format) return { name: trimmed.slice(0, dot), format };
  if (OTHER_FORMATS.has(extension.toLowerCase())) return { refused: extension };
  return { name: trimmed };
}

/** What an image is saved as: its name and its format's extension. */
export function fileName(page: { name: string; format: Format }): string {
  return `${page.name}.${page.format}`;
}

/** `1`, `1 and 3`, `1, 2 and 4`. */
function numbers(list: number[]): string {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** Where the shown image is, for the status bar. */
export function positionLabel(position: number, count: number): string {
  return `Image ${position + 1} of ${count}`;
}

/** What closing asks when images are not saved: which ones. */
export function closeQuestion(unsaved: number[], count: number): string {
  if (count <= 1) return "This image has changes that are not saved.";
  const which = unsaved.length === 1 ? `Image ${unsaved[0]} of ${count} has` : `Images ${numbers(unsaved)} of ${count} have`;
  return `${which} changes that are not saved. Closing the editor discards every image in it.`;
}

/** What Remove Image asks when the image is not saved. */
export function removeQuestion(position: number, count: number): string {
  return `Image ${position + 1} of ${count} has changes that are not saved.`;
}

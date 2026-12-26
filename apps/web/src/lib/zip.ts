/** Pure helpers for the Zip files and Extract ZIP pages. */

export interface TreeEntry {
  index: number;
  name: string;
  size: number;
  directory: boolean;
}

export interface TreeRow {
  /** 0 for the top level. */
  depth: number;
  /** The last part of the path, shown indented. */
  label: string;
  path: string;
  folder: boolean;
  /** The entry for files and folders stored in the archive; undefined for folders only implied by paths. */
  index?: number;
  size: number;
}

/**
 * Turns a flat list of paths into rows of a folder tree: folders first, then files, each sorted
 * by name, with every folder shown once even if the archive does not list it.
 */
export function treeRows(entries: TreeEntry[]): TreeRow[] {
  interface Folder { folders: Map<string, Folder>; files: TreeEntry[]; index?: number; size: number }
  const root: Folder = { folders: new Map(), files: [], size: 0 };
  for (const entry of entries) {
    const parts = entry.name.split("/").filter(Boolean);
    if (!parts.length) continue;
    const last = entry.directory ? parts.length : parts.length - 1;
    let folder = root;
    for (let i = 0; i < last; i++) {
      let next = folder.folders.get(parts[i]);
      if (!next) {
        next = { folders: new Map(), files: [], size: 0 };
        folder.folders.set(parts[i], next);
      }
      if (!entry.directory) next.size += entry.size;
      folder = next;
    }
    if (entry.directory) folder.index ??= entry.index;
    else folder.files.push(entry);
  }
  const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
  const rows: TreeRow[] = [];
  const walk = (folder: Folder, depth: number, prefix: string) => {
    for (const name of [...folder.folders.keys()].sort(compare)) {
      const child = folder.folders.get(name)!;
      const path = prefix + name;
      rows.push({ depth, label: name, path, folder: true, index: child.index, size: child.size });
      walk(child, depth + 1, path + "/");
    }
    for (const file of [...folder.files].sort((a, b) => compare(a.name, b.name))) {
      rows.push({ depth, label: file.name.slice(prefix.length), path: file.name, folder: false, index: file.index, size: file.size });
    }
  };
  walk(root, 0, "");
  return rows;
}

/**
 * A name for saving one file from an archive as a plain download (browsers save downloads
 * into one folder): the file's own name, or with its folders joined by "_" when another file
 * being saved has the same name.
 */
export function downloadNames(paths: string[]) {
  const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  const counts = new Map<string, number>();
  for (const path of paths) counts.set(base(path).toLowerCase(), (counts.get(base(path).toLowerCase()) ?? 0) + 1);
  const taken = new Set<string>();
  return paths.map((path) => {
    let name = counts.get(base(path).toLowerCase())! > 1 ? path.replaceAll("/", "_") : base(path);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name, extension = dot > 0 ? name.slice(dot) : "";
    for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${stem} (${number})${extension}`;
    taken.add(name.toLowerCase());
    return name;
  });
}

/** The ZIP's file name: the shared top folder, the single file's name, or "files". */
export function zipFileName(paths: string[]) {
  if (!paths.length) return "files.zip";
  const tops = new Set(paths.map((path) => (path.includes("/") ? path.slice(0, path.indexOf("/")) : "")));
  const [top] = tops;
  if (tops.size === 1 && top) return `${top}.zip`;
  if (paths.length === 1) {
    const name = paths[0].slice(paths[0].lastIndexOf("/") + 1);
    const dot = name.lastIndexOf(".");
    return `${dot > 0 ? name.slice(0, dot) : name}.zip`;
  }
  return "files.zip";
}

/** "37% smaller", "about the same size" or "2% bigger". */
export function sizeChange(before: number, after: number) {
  if (!before) return "";
  const percent = Math.round((1 - after / before) * 100);
  if (percent > 0) return `${percent}% smaller`;
  if (percent < 0) return `${-percent}% bigger`;
  return "about the same size";
}

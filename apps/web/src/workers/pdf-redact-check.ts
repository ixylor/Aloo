// Check the page editor's freshly written, plain cross-reference table and objects.
// Unknown syntax or objects require a picture-only copy. This never reads the input PDF.
type Reference = { ref: number };
type Dict = Map<string, Value>;
type Value = number | string | boolean | null | Reference | Dict | Value[];
type PdfObject = { value: Value; stream: boolean };

const decoder = new TextDecoder("latin1");
const token = /\s*(<<|>>|\[|\]|\/[^\s()[\]<>/{%}]+|<[0-9a-fA-F]*>|\((?:[^()\\]|\\[\s\S])*\)|[+-]?(?:\d+(?:\.\d*)?|\.\d+)|[a-zA-Z]+)\s*/y;
const reference = /^(\d+)\s+0\s+R(?=\s|[\[\]<>/]|$)/;
const plainNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const only = (dict: Dict, keys: Set<string>) => [...dict.keys()].every((key) => keys.has(key));
const keys = (names: string) => new Set(names.split(" "));
const isRef = (value: Value | undefined): value is Reference =>
  typeof value === "object" && value !== null && "ref" in value;

function requireCheck(condition: unknown): asserts condition {
  if (!condition) throw new Error("The PDF contains objects that cannot be checked.");
}

function readValue(source: string, start = 0) {
  let at = start;
  function value(depth: number): Value {
    requireCheck(depth < 32);
    // Most values are single tokens. References begin with a positive integer.
    if (/\d/.test(source[at] ?? "")) {
      const match = reference.exec(source.slice(at, at + 32));
      if (match) {
        at += match[0].length;
        while (at < source.length && /\s/.test(source[at])) at++;
        return { ref: Number(match[1]) };
      }
    }
    const item = next();
    if (item === "<<") {
      const dict: Dict = new Map();
      while (!source.startsWith(">>", at)) {
        const key = next();
        requireCheck(key.startsWith("/") && !key.includes("#") && !dict.has(key.slice(1)));
        dict.set(key.slice(1), value(depth + 1));
      }
      next();
      return dict;
    }
    if (item === "[") {
      const items: Value[] = [];
      while (source[at] !== "]") items.push(value(depth + 1));
      next();
      return items;
    }
    if (plainNumber.test(item)) return Number(item);
    if (item === "true" || item === "false") return item === "true";
    if (item === "null") return null;
    requireCheck(item.startsWith("/") || item.startsWith("<") && item !== "<<" || item.startsWith("("));
    return item;
  }
  function next() {
    token.lastIndex = at;
    const match = token.exec(source);
    requireCheck(match);
    at = token.lastIndex;
    return match[1];
  }
  const read = value(0);
  return { read, at };
}

const trailerKeys = keys("Root Size ID");
const catalogKeys = keys("Type Pages");
const treeKeys = keys("Type Count Kids");
const pageKeys = keys("Type Parent Resources Contents MediaBox CropBox BleedBox TrimBox ArtBox Rotate UserUnit Group");
const resourceKeys = keys("Font XObject ExtGState ColorSpace ProcSet Pattern Shading");
const graphicsTypes = keys("/Font /FontDescriptor /XObject /ExtGState /Encoding /Pattern /CMap /Function /Group");
const graphicsSubtypes = keys("/Type0 /Type1 /MMType1 /Type3 /TrueType /CIDFontType0 /CIDFontType2 /Type1C /CIDFontType0C /OpenType");
const pictureSubtypes = keys("/Image /Form");
const graphicsKeys = keys(
  "Type Subtype Length Length1 Length2 Length3 Filter DecodeParms Predictor Colors Columns EarlyChange " +
  "BitsPerComponent Width Height ColorSpace Decode ImageMask Mask SMask SMaskInData Interpolate Intent " +
  "FormType BBox Matrix Resources Group S CS I K " +
  "BaseFont FirstChar LastChar Widths Encoding BaseEncoding Differences FontDescriptor FontName " +
  "Flags FontBBox ItalicAngle Ascent Descent CapHeight XHeight StemV StemH MissingWidth AvgWidth MaxWidth " +
  "FontFile FontFile2 FontFile3 DescendantFonts ToUnicode CIDSystemInfo Registry Ordering Supplement " +
  "CIDToGIDMap DW W DW2 W2 CMapName WMode UseCMap " +
  "CA ca BM AIS TK SA LW LC LJ ML D RI OP op OPM Font " +
  "N Alternate Range Domain FunctionType Size BitsPerSample Order Encode C0 C1 Functions Bounds " +
  "PatternType PaintType TilingType XStep YStep Shading ShadingType Background AntiAlias Coords Extend Function",
);

function editorObjects(bytes: Uint8Array) {
  const length = bytes.length;
  const end = decoder.decode(bytes.subarray(Math.max(0, length - 96)));
  const xref = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(end)?.[1]);
  requireCheck(xref > 0 && xref < length && length - xref <= 12_000_000);
  const table = decoder.decode(bytes.subarray(xref));
  const head = /^xref\s+0 (\d+)\r?\n0000000000 65535 f[ \t]*\r?\n/.exec(table);
  requireCheck(head);
  const count = Number(head[1]);
  requireCheck(count > 1 && count <= 500_000);
  const entry = /(\d{10}) 00000 n[ \t]*\r?\n/y;
  entry.lastIndex = head[0].length;
  const offsets: { id: number; from: number }[] = [];
  for (let id = 1; id < count; id++) {
    const match = entry.exec(table);
    requireCheck(match);
    offsets.push({ id, from: Number(match[1]) });
  }
  const tail = table.slice(entry.lastIndex);
  const trailerStart = /^trailer\s+/.exec(tail);
  requireCheck(trailerStart);
  const { read: trailer, at } = readValue(tail, trailerStart[0].length);
  requireCheck(trailer instanceof Map && only(trailer, trailerKeys) && trailer.get("Size") === count);
  requireCheck(new RegExp(String.raw`^startxref\s+${xref}\s+%%EOF\s*$`).test(tail.slice(at)));
  const id = trailer.get("ID");
  requireCheck(id === undefined || Array.isArray(id) && id.length === 2 &&
    id.every((item) => typeof item === "string" && /^<[a-f\d]{32}>$/i.test(item)));

  offsets.sort((a, b) => a.from - b.from);
  const first = offsets[0].from;
  requireCheck(first < 40 && /^%PDF-\d\.\d\r?\n%[^\r\n]{4}\r?\n$/.test(decoder.decode(bytes.subarray(0, first))));
  const objects = new Map<number, PdfObject>();
  for (const [index, { id, from }] of offsets.entries()) {
    const to = offsets[index + 1]?.from ?? xref;
    requireCheck(from < to && to <= xref);
    const source = decoder.decode(bytes.subarray(from, Math.min(to, from + 65_536)));
    const header = /^\d+ 0 obj\s+/.exec(source);
    requireCheck(header && header[0].startsWith(`${id} `));
    const { read, at } = readValue(source, header[0].length);
    const stream = /^stream\r?\n/.exec(source.slice(at, at + 8));
    if (stream) {
      requireCheck(read instanceof Map);
      const size = read.get("Length");
      requireCheck(typeof size === "number" && Number.isSafeInteger(size) && size >= 0);
      const endStream = from + at + stream[0].length + size;
      requireCheck(endStream < to && to - endStream <= 32 &&
        /^\s*endstream\s+endobj\s*$/.test(decoder.decode(bytes.subarray(endStream, to))));
    } else {
      requireCheck(to - from === source.length && /^endobj\s*$/.test(source.slice(at)));
    }
    objects.set(id, { value: read, stream: Boolean(stream) });
  }
  return { root: trailer.get("Root"), objects };
}

function checkPages(bytes: Uint8Array, total: number, picturePages: ReadonlySet<number>) {
  const { root, objects } = editorObjects(bytes);
  const structure = new Set<number>();
  const checked = new Set<number>();

  function structural(ref: Value | undefined, type: string, allowed: Set<string>) {
    requireCheck(isRef(ref) && !structure.has(ref.ref));
    const object = objects.get(ref.ref);
    requireCheck(object && !object.stream && object.value instanceof Map &&
      object.value.get("Type") === type && only(object.value, allowed));
    structure.add(ref.ref);
    return object.value;
  }
  const catalog = structural(root, "/Catalog", catalogKeys);
  const parent = catalog.get("Pages");
  const tree = structural(parent, "/Pages", treeKeys);
  const kids = tree.get("Kids");
  requireCheck(isRef(parent) && Array.isArray(kids) && kids.length === total && tree.get("Count") === total);
  const parentId = parent.ref;
  const pages = kids.map((kid) => structural(kid, "/Page", pageKeys));
  let fromOriginal = true;

  function resources(value: Value, depth: number) {
    const dict = dereference(value, depth, resources);
    if (dict === undefined) return;
    requireCheck(dict instanceof Map && only(dict, resourceKeys));
    for (const [key, value] of dict) {
      // A shared image or reusable drawing can carry content from an excluded
      // page, even when the kept page never draws it.
      requireCheck(!fromOriginal || key !== "XObject");
      if (key === "ProcSet") drawData(value, depth + 1);
      else bindings(value, depth + 1);
    }
  }
  function bindings(value: Value, depth: number) {
    const dict = dereference(value, depth, bindings);
    if (dict === undefined) return;
    requireCheck(dict instanceof Map);
    for (const value of dict.values()) drawData(value, depth + 1);
  }
  function dereference(value: Value, depth: number, visit: (value: Value, depth: number) => void) {
    requireCheck(depth < 48);
    if (!isRef(value)) return value;
    requireCheck(!structure.has(value.ref));
    const object = objects.get(value.ref);
    requireCheck(object && (!object.stream || visit === drawData));
    // Validate each object in each role. A resource map's names are not dictionary keys.
    const role = visit === drawData ? 0 : visit === resources ? 1 : 2;
    const mark = value.ref * 3 + role;
    if (!checked.has(mark)) {
      checked.add(mark);
      visit(object.value, depth + 1);
    }
  }
  function drawData(value: Value, depth: number) {
    const item = dereference(value, depth, drawData);
    if (item instanceof Map) {
      requireCheck(only(item, graphicsKeys));
      const type = item.get("Type");
      requireCheck(type === undefined || typeof type === "string" && graphicsTypes.has(type) &&
        (!fromOriginal || type !== "/XObject"));
      const subtype = item.get("Subtype");
      requireCheck(subtype === undefined || typeof subtype === "string" &&
        (graphicsSubtypes.has(subtype) || !fromOriginal && pictureSubtypes.has(subtype)));
      for (const [key, child] of item) {
        if (key === "Resources") resources(child, depth + 1);
        else if (key === "Registry" || key === "Ordering") {
          requireCheck(typeof child === "string" && /^\([a-zA-Z0-9.-]+\)$/.test(child));
        } else drawData(child, depth + 1);
      }
    } else if (Array.isArray(item)) {
      for (const child of item) drawData(child, depth + 1);
    } else if (typeof item === "string") requireCheck(item.startsWith("/"));
  }
  function checkPage(page: Dict) {
    const link = page.get("Parent");
    requireCheck(isRef(link) && link.ref === parentId);
    for (const [key, value] of page) {
      if (key === "Resources") resources(value, 0);
      else if (key !== "Parent") drawData(value, 0);
    }
  }
  // Check the retained pages before allowing objects from the picture builder.
  for (const [index, page] of pages.entries()) if (!picturePages.has(index)) checkPage(page);
  fromOriginal = false;
  for (const [index, page] of pages.entries()) if (picturePages.has(index)) checkPage(page);
  const visited = new Set([...checked].map((mark) => Math.floor(mark / 3)));
  requireCheck(visited.size + structure.size === objects.size);
}

export function canKeepPdfPages(bytes: Uint8Array, pages: number, picturePages: ReadonlySet<number>) {
  try {
    checkPages(bytes, pages, picturePages);
    return true;
  } catch {
    return false;
  }
}

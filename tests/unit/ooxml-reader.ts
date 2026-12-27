/**
 * A strict little reader for the Office files the site writes, used by the tests: it parses XML
 * (failing on anything not well formed), checks a package's content types and relationships,
 * and reads the text back out of Word, Excel and PowerPoint parts.
 */
import type { ArchiveEngine } from "../../engines/archive/js/archive";

export interface XmlElement { name: string; attributes: Record<string, string>; children: (XmlElement | string)[] }

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string, where: string) {
  return text.replace(/&([^;]*);/g, (_, name: string) => {
    if (name in entities) return entities[name];
    const code = /^#x([0-9a-f]+)$/i.exec(name)?.[1] ? parseInt(name.slice(2), 16) : /^#(\d+)$/.exec(name) ? Number(name.slice(1)) : NaN;
    if (!Number.isFinite(code)) throw new Error(`Unknown entity &${name}; in ${where}`);
    return String.fromCodePoint(code);
  });
}

/** Parses XML into elements; throws on anything that is not well formed. */
export function parseXml(text: string): XmlElement {
  let at = 0;
  const declaration = /^<\?xml [^?]*\?>\s*/.exec(text);
  if (declaration) at = declaration[0].length;
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  const name = /[A-Za-z_][\w.:-]*/y;
  while (at < text.length) {
    const open = text.indexOf("<", at);
    const chunk = text.slice(at, open < 0 ? text.length : open);
    if (chunk) {
      if (/&(?![a-z]+;|#\d+;|#x[0-9a-f]+;)/i.test(chunk)) throw new Error(`Bare & at ${at}`);
      if (!stack.length) {
        if (chunk.trim()) throw new Error(`Text outside the root at ${at}`);
      } else stack[stack.length - 1].children.push(decode(chunk, "text"));
    }
    if (open < 0) break;
    at = open + 1;
    if (text[at] === "/") {
      name.lastIndex = at + 1;
      const match = name.exec(text);
      if (!match) throw new Error(`Bad closing tag at ${at}`);
      const close = text.indexOf(">", name.lastIndex);
      if (close < 0 || text.slice(name.lastIndex, close).trim()) throw new Error(`Bad closing tag at ${at}`);
      const element = stack.pop();
      if (!element || element.name !== match[0]) throw new Error(`</${match[0]}> does not close <${element?.name}>`);
      at = close + 1;
      continue;
    }
    name.lastIndex = at;
    const match = name.exec(text);
    if (!match) throw new Error(`Bad tag at ${at}: ${text.slice(at - 1, at + 20)}`);
    const element: XmlElement = { name: match[0], attributes: {}, children: [] };
    at = name.lastIndex;
    for (;;) {
      const space = /\s*/y;
      space.lastIndex = at;
      space.exec(text);
      const hadSpace = space.lastIndex > at;
      at = space.lastIndex;
      if (text.startsWith("/>", at) || text[at] === ">") break;
      if (!hadSpace) throw new Error(`No space before an attribute of <${element.name}>`);
      const attribute = /([A-Za-z_][\w.:-]*)="([^"<]*)"/y;
      attribute.lastIndex = at;
      const found = attribute.exec(text);
      if (!found) throw new Error(`Bad attribute in <${element.name}>: ${text.slice(at, at + 30)}`);
      if (found[1] in element.attributes) throw new Error(`Repeated attribute ${found[1]} in <${element.name}>`);
      element.attributes[found[1]] = decode(found[2], `${element.name}@${found[1]}`);
      at = attribute.lastIndex;
    }
    if (stack.length) stack[stack.length - 1].children.push(element);
    else if (root) throw new Error("Two root elements");
    else root = element;
    if (text.startsWith("/>", at)) at += 2;
    else {
      at += 1;
      stack.push(element);
    }
  }
  if (stack.length) throw new Error(`<${stack[stack.length - 1].name}> is not closed`);
  if (!root) throw new Error("No root element");
  return root;
}

/** Every element below `element` (and itself) with this name, in document order. */
export function all(element: XmlElement, wanted: string): XmlElement[] {
  const found: XmlElement[] = [];
  const walk = (node: XmlElement) => {
    if (node.name === wanted) found.push(node);
    for (const child of node.children) if (typeof child !== "string") walk(child);
  };
  walk(element);
  return found;
}

export const textOf = (element: XmlElement): string =>
  element.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");

/** Unpacks a ZIP into its files. */
export async function unzip(engine: ArchiveEngine, zip: Blob) {
  const { entries } = await engine.list(zip);
  const files = new Map<string, Uint8Array>();
  for (const entry of entries) files.set(entry.name, new Uint8Array(await (await engine.extract(zip, entry)).arrayBuffer()));
  return { files, names: entries.map((entry) => entry.name) };
}

const utf8 = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

/**
 * Checks a package: every XML part parses, every part has a content type, the package points at
 * its main part, and every relationship points at a part that is there.
 */
export function checkPackage(files: Map<string, Uint8Array>, mainType: string) {
  const parsed = new Map<string, XmlElement>();
  for (const [name, bytes] of files) if (/\.(xml|rels)$/.test(name)) parsed.set(name, parseXml(utf8(bytes)));
  const types = parsed.get("[Content_Types].xml");
  if (!types) throw new Error("No [Content_Types].xml");
  const defaults = new Map(all(types, "Default").map((item) => [item.attributes.Extension.toLowerCase(), item.attributes.ContentType]));
  const overrides = new Map(all(types, "Override").map((item) => [item.attributes.PartName, item.attributes.ContentType]));
  for (const part of overrides.keys()) if (!files.has(part.slice(1))) throw new Error(`Content type for a missing part ${part}`);
  const typeOf = (name: string) => overrides.get("/" + name) ?? defaults.get(name.split(".").pop()!.toLowerCase());
  for (const name of files.keys()) {
    if (name === "[Content_Types].xml") continue;
    if (!typeOf(name)) throw new Error(`No content type for ${name}`);
  }
  for (const [name, element] of parsed) {
    if (!name.endsWith(".rels")) continue;
    const folder = name.replace(/_rels\/[^/]*\.rels$/, "");
    const ids = new Set<string>();
    for (const relationship of all(element, "Relationship")) {
      const { Id, Target, TargetMode } = relationship.attributes;
      if (ids.has(Id)) throw new Error(`Repeated relationship ${Id} in ${name}`);
      ids.add(Id);
      if (TargetMode === "External") continue;
      const resolved = resolve(folder, Target);
      if (!files.has(resolved)) throw new Error(`${name} points at a missing part ${Target}`);
    }
  }
  const root = parsed.get("_rels/.rels");
  const main = root && all(root, "Relationship").find((item) => item.attributes.Type.endsWith("/officeDocument"));
  if (!main) throw new Error("The package does not name its main part");
  if (typeOf(main.attributes.Target) !== mainType) throw new Error(`The main part has type ${typeOf(main.attributes.Target)}`);
  return { parsed, main: main.attributes.Target, typeOf };
}

function resolve(folder: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (folder + target).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

/** A part's relationships, by id, resolved to part names. */
export function relationsOf(files: Map<string, Uint8Array>, part: string) {
  const slash = part.lastIndexOf("/");
  const folder = part.slice(0, slash + 1);
  const relsName = `${folder}_rels/${part.slice(slash + 1)}.rels`;
  const bytes = files.get(relsName);
  if (!bytes) return new Map<string, string>();
  return new Map(all(parseXml(utf8(bytes)), "Relationship").map((item) => [item.attributes.Id, resolve(folder, item.attributes.Target)]));
}

/** The paragraphs of a Word document (tabs as "\t"), and its tables as rows of cell text. */
export function readDocx(files: Map<string, Uint8Array>) {
  const document = parseXml(utf8(files.get("word/document.xml")!));
  const paragraphText = (paragraph: XmlElement) => {
    let text = "";
    const walk = (node: XmlElement) => {
      if (node.name === "w:t") text += textOf(node);
      else if (node.name === "w:tab") text += "\t";
      else for (const child of node.children) if (typeof child !== "string") walk(child);
    };
    walk(paragraph);
    return text;
  };
  const body = all(document, "w:body")[0];
  const paragraphs: string[] = [];
  const tables: string[][][] = [];
  const pictures: string[] = [];
  const relations = relationsOf(files, "word/document.xml");
  for (const child of body.children) {
    if (typeof child === "string") continue;
    if (child.name === "w:p") {
      paragraphs.push(paragraphText(child));
      for (const blip of all(child, "a:blip")) pictures.push(relations.get(blip.attributes["r:embed"])!);
    } else if (child.name === "w:tbl") {
      tables.push(all(child, "w:tr").map((row) => all(row, "w:tc").map((cell) => all(cell, "w:p").map(paragraphText).join("\n"))));
    }
  }
  return { document, paragraphs, tables, pictures };
}

export type ReadCell = string | { value: number; format?: string };

/** The sheets of an Excel workbook: names and rows of cells (text, or numbers with their format code). */
export function readXlsx(files: Map<string, Uint8Array>) {
  const workbook = parseXml(utf8(files.get("xl/workbook.xml")!));
  const relations = relationsOf(files, "xl/workbook.xml");
  const styles = parseXml(utf8(files.get("xl/styles.xml")!));
  const formats = new Map(all(styles, "numFmt").map((item) => [item.attributes.numFmtId, item.attributes.formatCode]));
  const xfs = all(all(styles, "cellXfs")[0], "xf");
  return all(workbook, "sheet").map((sheet) => {
    const part = parseXml(utf8(files.get(relations.get(sheet.attributes["r:id"])!)!));
    const rows: ReadCell[][] = [];
    for (const row of all(part, "row")) {
      const index = Number(row.attributes.r) - 1;
      const cells: ReadCell[] = [];
      for (const cell of all(row, "c")) {
        const column = cell.attributes.r.replace(/\d+$/, "").split("").reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
        if (cell.attributes.t === "inlineStr") cells[column] = all(cell, "t").map(textOf).join("");
        else {
          const style = xfs[Number(cell.attributes.s ?? 0)];
          const format = formats.get(style?.attributes.numFmtId ?? "0");
          cells[column] = format ? { value: Number(textOf(all(cell, "v")[0])), format } : { value: Number(textOf(all(cell, "v")[0])) };
        }
      }
      rows[index] = cells;
    }
    return { name: sheet.attributes.name, rows: Array.from(rows, (row) => row ?? []) };
  });
}

/** The slides of a PowerPoint deck: their text (lines) and picture part. */
export function readPptx(files: Map<string, Uint8Array>) {
  const presentation = parseXml(utf8(files.get("ppt/presentation.xml")!));
  const relations = relationsOf(files, "ppt/presentation.xml");
  const size = all(presentation, "p:sldSz")[0].attributes;
  const slides = all(presentation, "p:sldId").map((item) => {
    const part = relations.get(item.attributes["r:id"])!;
    const slide = parseXml(utf8(files.get(part)!));
    const own = relationsOf(files, part);
    return {
      part,
      text: all(slide, "a:p").map((paragraph) => all(paragraph, "a:t").map(textOf).join("")).join("\n"),
      pictures: all(slide, "a:blip").map((blip) => own.get(blip.attributes["r:embed"])!),
      order: all(slide, "p:spTree")[0].children.filter((child): child is XmlElement => typeof child !== "string").map((child) => child.name),
    };
  });
  return { width: Number(size.cx), height: Number(size.cy), slides };
}

/**
 * Word (.docx), Excel (.xlsx) and PowerPoint (.pptx) files are ZIPs of XML parts (Office Open
 * XML). These helpers write the smallest set of parts each program needs; the ZIP itself is made
 * by the archive engine. Sizes are in points (1/72 inch) unless named otherwise.
 */

/** One file inside the package: XML text or a picture. */
export interface Part { path: string; data: string | Blob }

const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Points to EMUs (the unit of DrawingML) and to twentieths of a point (Word's "twips"). */
export const emu = (points: number) => Math.max(0, Math.round(points * 12700));
export const twips = (points: number) => Math.max(0, Math.round(points * 20));

/** Text made safe for XML: markup characters escaped, characters XML can't hold dropped. */
export function xmlText(text: string) {
  return text
    // Control characters, lone surrogates and the two non-characters are not allowed in XML 1.0.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const ns = {
  types: "http://schemas.openxmlformats.org/package/2006/content-types",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  s: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
};

/** Relationship types, by their last word. */
const rel = (kind: string) => kind.startsWith("http") ? kind : `${ns.r}/${kind}`;
const relTypes = {
  document: rel("officeDocument"),
  core: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
  app: rel("extended-properties"),
  styles: rel("styles"),
  image: rel("image"),
  worksheet: rel("worksheet"),
  slide: rel("slide"),
  slideMaster: rel("slideMaster"),
  slideLayout: rel("slideLayout"),
  theme: rel("theme"),
  presProps: rel("presProps"),
  viewProps: rel("viewProps"),
  tableStyles: rel("tableStyles"),
  settings: rel("settings"),
};

/** Content types, by part. */
const types = {
  rels: "application/vnd.openxmlformats-package.relationships+xml",
  xml: "application/xml",
  jpeg: "image/jpeg",
  png: "image/png",
  core: "application/vnd.openxmlformats-package.core-properties+xml",
  app: "application/vnd.openxmlformats-officedocument.extended-properties+xml",
  document: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
  wordStyles: "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
  wordSettings: "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml",
  workbook: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
  worksheet: "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
  sheetStyles: "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
  presentation: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
  slide: "application/vnd.openxmlformats-officedocument.presentationml.slide+xml",
  slideMaster: "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
  slideLayout: "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
  theme: "application/vnd.openxmlformats-officedocument.theme+xml",
  presProps: "application/vnd.openxmlformats-officedocument.presentationml.presProps+xml",
  viewProps: "application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml",
  tableStyles: "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml",
};

/** The file types of the three packages, for downloads. */
export const officeTypes = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

interface Relationship { id: string; type: string; target: string }

function relationships(list: Relationship[]) {
  return head + `<Relationships xmlns="${ns.rels}">` +
    list.map(({ id, type, target }) => `<Relationship Id="${id}" Type="${type}" Target="${xmlText(target)}"/>`).join("") +
    "</Relationships>";
}

/** [Content_Types].xml: XML, relationships and pictures by extension, every other part by name. */
function contentTypes(overrides: [string, string][], pictures: boolean) {
  return head + `<Types xmlns="${ns.types}">` +
    `<Default Extension="rels" ContentType="${types.rels}"/><Default Extension="xml" ContentType="${types.xml}"/>` +
    (pictures ? `<Default Extension="jpeg" ContentType="${types.jpeg}"/><Default Extension="png" ContentType="${types.png}"/>` : "") +
    overrides.map(([part, type]) => `<Override PartName="/${part}" ContentType="${type}"/>`).join("") +
    "</Types>";
}

/** W3C date and time without fractions, as the core properties want it. */
const w3cDate = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");

function coreProperties(title: string, created: Date) {
  const when = w3cDate(created);
  return head + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${xmlText(title)}</dc:title>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${when}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${when}</dcterms:modified>` +
    "</cp:coreProperties>";
}

const appProperties = () => head +
  '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Alloo</Application></Properties>';

/** The parts every package has: its main part, core and app properties, and their types. */
function packageParts(main: string, mainType: string, title: string, created: Date, overrides: [string, string][], pictures: boolean): Part[] {
  return [
    { path: "[Content_Types].xml", data: contentTypes([[main, mainType], ...overrides,
      ["docProps/core.xml", types.core], ["docProps/app.xml", types.app]], pictures) },
    { path: "_rels/.rels", data: relationships([
      { id: "rId1", type: relTypes.document, target: main },
      { id: "rId2", type: relTypes.core, target: "docProps/core.xml" },
      { id: "rId3", type: relTypes.app, target: "docProps/app.xml" },
    ]) },
    { path: "docProps/core.xml", data: coreProperties(title, created) },
    { path: "docProps/app.xml", data: appProperties() },
  ];
}

/** A picture to put in a package: JPEG or PNG bytes and its shown size in points. */
export interface Picture { data: Blob; type: "jpeg" | "png"; width: number; height: number }

/** DrawingML for a picture (shared by Word and PowerPoint). */
function graphic(id: number, name: string, relId: string, cx: number, cy: number) {
  return `<a:graphic xmlns:a="${ns.a}"><a:graphicData uri="${ns.pic}"><pic:pic xmlns:pic="${ns.pic}">` +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="${xmlText(name)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    "</pic:pic></a:graphicData></a:graphic>";
}

// ---------------------------------------------------------------------------------------------
// Word

export type DocBlock =
  /** Text; "\t" becomes a tab. `size` in points (omit for the normal size). */
  | { kind: "paragraph"; text: string; bold?: boolean; size?: number; heading?: 1 | 2 }
  /** A table; `widths` are the column widths in points. */
  | { kind: "table"; rows: string[][]; widths: number[]; boldFirstRow?: boolean }
  | { kind: "picture"; picture: Picture };

export interface DocPage {
  width: number;
  height: number;
  blocks: DocBlock[];
  /** "Keep the page look": the page as one picture in front, with `blocks` (its words) behind it. */
  look?: Picture;
}

export interface DocxInput { title: string; created: Date; pages: DocPage[] }

/** Word's page size limits: 0.1 inch to 22 inches a side. */
const pageSide = (points: number) => Math.min(1584, Math.max(7.2, Number.isFinite(points) ? points : 612));

function run(text: string, props: string) {
  const pieces = text.split("\t");
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : "";
  return pieces.map((piece, index) => (index ? `<w:r>${rPr}<w:tab/></w:r>` : "") +
    (piece ? `<w:r>${rPr}<w:t xml:space="preserve">${xmlText(piece)}</w:t></w:r>` : "")).join("");
}

function runProps(bold?: boolean, size?: number) {
  let props = bold ? "<w:b/><w:bCs/>" : "";
  if (size && Number.isFinite(size)) {
    const half = Math.min(400, Math.max(2, Math.round(size * 2)));
    props += `<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`;
  }
  return props;
}

/** Writes a Word document. Pages follow each other with page breaks (or sections, to keep the look). */
export function docx({ title, created, pages }: DocxInput): Part[] {
  const media: Part[] = [];
  const rels: Relationship[] = [
    { id: "rId1", type: relTypes.styles, target: "styles.xml" },
    { id: "rId2", type: relTypes.settings, target: "settings.xml" },
  ];
  let drawing = 0;
  const addPicture = (picture: Picture) => {
    drawing++;
    const id = `rId${rels.length + 1}`;
    const target = `media/image${drawing}.${picture.type}`;
    rels.push({ id, type: relTypes.image, target });
    media.push({ path: `word/${target}`, data: picture.data });
    return id;
  };
  const first = pages[0] ?? { width: 612, height: 792, blocks: [] };
  const margin = 54;
  const body: string[] = [];
  const section = (page: DocPage, look: boolean) => {
    const width = pageSide(page.width), height = pageSide(page.height);
    const edge = look ? 0 : margin;
    return `<w:sectPr><w:pgSz w:w="${twips(width)}" w:h="${twips(height)}"${width > height ? ' w:orient="landscape"' : ""}/>` +
      `<w:pgMar w:top="${twips(edge)}" w:right="${twips(edge)}" w:bottom="${twips(edge)}" w:left="${twips(edge)}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
  };

  pages.forEach((page, pageIndex) => {
    const look = page.look;
    const usable = Math.max(36, pageSide(look ? page.width : first.width) - 2 * margin);
    let breakNext = pageIndex > 0 && !look;
    let lastWasTable = false;
    const paragraph = (inner: string, props = "") => {
      const pPr = (breakNext ? "<w:pageBreakBefore/>" : "") + props;
      breakNext = false;
      lastWasTable = false;
      body.push(`<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${inner}</w:p>`);
    };
    if (look) {
      // The page picture, in front of the text and fixed to the page's top left corner.
      const relId = addPicture(look);
      const cx = emu(pageSide(page.width)), cy = emu(pageSide(page.height));
      paragraph(`<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${drawing + 2}" ` +
        'behindDoc="0" locked="1" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>' +
        '<wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH>' +
        '<wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>' +
        `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>` +
        `<wp:docPr id="${drawing}" name="Page ${pageIndex + 1}"/><wp:cNvGraphicFramePr/>` +
        graphic(drawing, `Page ${pageIndex + 1}`, relId, cx, cy) + "</wp:anchor></w:drawing></w:r>",
      '<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>');
    }
    for (const block of page.blocks) {
      if (block.kind === "paragraph") {
        if (look) {
          // Words behind the picture: tiny, so a full page of them fits behind it.
          paragraph(run(block.text, runProps(false, 1)), '<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>');
          continue;
        }
        const style = block.heading ? `<w:pStyle w:val="Heading${block.heading}"/>` : "";
        paragraph(run(block.text, runProps(block.bold && !block.heading, block.heading ? undefined : block.size)), style);
      } else if (block.kind === "table") {
        const columns = Math.max(1, ...block.rows.map((row) => row.length));
        const given = Array.from({ length: columns }, (_, index) => Math.max(18, block.widths[index] ?? 72));
        const total = given.reduce((sum, width) => sum + width, 0);
        const scale = total > usable ? usable / total : 1;
        const widths = given.map((width) => twips(width * scale));
        if (breakNext || lastWasTable) paragraph("");
        body.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>` +
          '<w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>' +
          `<w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>` +
          block.rows.map((row, rowIndex) => "<w:tr>" + widths.map((width, column) =>
            `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p>${run(row[column] ?? "", runProps(rowIndex === 0 && block.boldFirstRow))}</w:p></w:tc>`,
          ).join("") + "</w:tr>").join("") +
          "</w:tbl>");
        lastWasTable = true;
      } else {
        const relId = addPicture(block.picture);
        const scale = Math.min(1, usable / Math.max(1, block.picture.width));
        const cx = emu(block.picture.width * scale), cy = emu(block.picture.height * scale);
        paragraph(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
          `<wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${drawing}" name="Picture ${drawing}"/>` +
          `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${ns.a}" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
          graphic(drawing, `Picture ${drawing}`, relId, cx, cy) + "</wp:inline></w:drawing></w:r>");
      }
    }
    if (look) {
      // Each page keeps its own size: a section ends with the page (the last one ends the body).
      if (pageIndex < pages.length - 1) body.push(`<w:p><w:pPr>${section(page, true)}</w:pPr></w:p>`);
    } else if (breakNext) paragraph("");
    if (lastWasTable && pageIndex === pages.length - 1) paragraph("");
  });
  if (!pages.length) body.push("<w:p/>");
  const last = pages[pages.length - 1];
  const document = head + `<w:document xmlns:w="${ns.w}" xmlns:r="${ns.r}" xmlns:wp="${ns.wp}" xmlns:a="${ns.a}" xmlns:pic="${ns.pic}"><w:body>` +
    body.join("") + section(last?.look ? last : first, Boolean(last?.look)) + "</w:body></w:document>";

  return [
    ...packageParts("word/document.xml", types.document, title, created,
      [["word/styles.xml", types.wordStyles], ["word/settings.xml", types.wordSettings]], media.length > 0),
    { path: "word/document.xml", data: document },
    { path: "word/_rels/document.xml.rels", data: relationships(rels) },
    { path: "word/styles.xml", data: wordStyles() },
    { path: "word/settings.xml", data: head + `<w:settings xmlns:w="${ns.w}"><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    ...media,
  ];
}

function wordStyles() {
  // Devanagari and other complex scripts use the "cs" font; Nirmala UI comes with Windows.
  const fonts = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Nirmala UI"/>';
  const heading = (level: 1 | 2, size: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:bCs/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`;
  return head + `<w:styles xmlns:w="${ns.w}">` +
    `<w:docDefaults><w:rPrDefault><w:rPr>${fonts}<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-IN" w:bidi="hi-IN"/></w:rPr></w:rPrDefault>` +
    '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    heading(1, 32) + heading(2, 26) +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/>' +
    '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/>' +
    '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>' +
    `<w:tblPr><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders></w:tblPr></w:style>` +
    "</w:styles>";
}

// ---------------------------------------------------------------------------------------------
// Excel

/** A cell: text, or a number with an optional number format (Excel's format code). */
export type SheetCell = string | { value: number; format?: string } | undefined;

export interface Sheet {
  name: string;
  rows: SheetCell[][];
  /** Column widths in characters (omit for the default). */
  widths?: number[];
  /** Rows (from 0) shown in bold. */
  boldRows?: number[];
}

export interface XlsxInput { title: string; created: Date; sheets: Sheet[] }

/** Excel's limits: 32,767 characters a cell, 16,384 columns, 1,048,576 rows. */
export const sheetLimits = { characters: 32767, columns: 16384, rows: 1048576 } as const;

/** "A", "B", … "Z", "AA" … for a column from 0. */
export function columnName(index: number) {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** A sheet name Excel accepts: no []:*?/\ characters, at most 31 long, not blank, unique. */
export function sheetName(wanted: string, taken: Set<string>) {
  const base = wanted.replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Sheet";
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
  taken.add(name.toLowerCase());
  return name;
}

/** Writes an Excel workbook with text as inline strings and numbers as numbers. */
export function xlsx({ title, created, sheets }: XlsxInput): Part[] {
  // Styles: one per (number format, bold) pair in use. 0 is the plain style.
  const formats = new Map<string, number>();
  const styles = new Map<string, number>([["0|0", 0]]);
  const styleList: { format: number; bold: boolean }[] = [{ format: 0, bold: false }];
  const styleOf = (format: string | undefined, bold: boolean) => {
    let formatId = 0;
    if (format) {
      if (!formats.has(format)) formats.set(format, 164 + formats.size);
      formatId = formats.get(format)!;
    }
    const key = `${formatId}|${bold ? 1 : 0}`;
    if (!styles.has(key)) {
      styles.set(key, styleList.length);
      styleList.push({ format: formatId, bold });
    }
    return styles.get(key)!;
  };

  const taken = new Set<string>();
  const list = (sheets.length ? sheets : [{ name: "Sheet1", rows: [] }]).map((sheet) => ({ ...sheet, name: sheetName(sheet.name, taken) }));
  const sheetParts: Part[] = list.map((sheet, index) => {
    const bold = new Set(sheet.boldRows ?? []);
    const rows = sheet.rows.slice(0, sheetLimits.rows);
    let widest = 0;
    const data = rows.map((row, rowIndex) => {
      const cells: string[] = [];
      row.slice(0, sheetLimits.columns).forEach((cell, column) => {
        if (cell === undefined || cell === "") return;
        widest = Math.max(widest, column + 1);
        const ref = `${columnName(column)}${rowIndex + 1}`;
        if (typeof cell === "string") {
          const style = styleOf(undefined, bold.has(rowIndex));
          cells.push(`<c r="${ref}"${style ? ` s="${style}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xmlText(cell.slice(0, sheetLimits.characters))}</t></is></c>`);
        } else if (Number.isFinite(cell.value)) {
          const style = styleOf(cell.format, bold.has(rowIndex));
          cells.push(`<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${cell.value}</v></c>`);
        }
      });
      return cells.length ? `<row r="${rowIndex + 1}">${cells.join("")}</row>` : "";
    }).join("");
    const widths = (sheet.widths ?? []).slice(0, sheetLimits.columns);
    const cols = widths.length
      ? "<cols>" + widths.map((width, column) => `<col min="${column + 1}" max="${column + 1}" width="${Math.min(255, Math.max(2, Math.round(width * 10) / 10))}" customWidth="1"/>`).join("") + "</cols>"
      : "";
    const dimension = widest && rows.length ? `A1:${columnName(widest - 1)}${rows.length}` : "A1";
    return {
      path: `xl/worksheets/sheet${index + 1}.xml`,
      data: head + `<worksheet xmlns="${ns.s}" xmlns:r="${ns.r}"><dimension ref="${dimension}"/>` +
        `<sheetViews><sheetView workbookViewId="0"${index === 0 ? ' tabSelected="1"' : ""}/></sheetViews>` +
        `<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${data}</sheetData></worksheet>`,
    };
  });

  const workbook = head + `<workbook xmlns="${ns.s}" xmlns:r="${ns.r}"><bookViews><workbookView/></bookViews><sheets>` +
    list.map((sheet, index) => `<sheet name="${xmlText(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("") +
    "</sheets></workbook>";
  const workbookRels = relationships([
    ...list.map((_, index) => ({ id: `rId${index + 1}`, type: relTypes.worksheet, target: `worksheets/sheet${index + 1}.xml` })),
    { id: `rId${list.length + 1}`, type: relTypes.styles, target: "styles.xml" },
  ]);
  const numFmts = formats.size
    ? `<numFmts count="${formats.size}">${[...formats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${xmlText(code)}"/>`).join("")}</numFmts>`
    : "";
  const stylesXml = head + `<styleSheet xmlns="${ns.s}">${numFmts}` +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${styleList.length}">` +
    styleList.map(({ format, bold }) => `<xf numFmtId="${format}" fontId="${bold ? 1 : 0}" fillId="0" borderId="0" xfId="0"` +
      `${format ? ' applyNumberFormat="1"' : ""}${bold ? ' applyFont="1"' : ""}/>`).join("") +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  return [
    ...packageParts("xl/workbook.xml", types.workbook, title, created, [
      ...sheetParts.map((part): [string, string] => [part.path, types.worksheet]),
      ["xl/styles.xml", types.sheetStyles],
    ], false),
    { path: "xl/workbook.xml", data: workbook },
    { path: "xl/_rels/workbook.xml.rels", data: workbookRels },
    { path: "xl/styles.xml", data: stylesXml },
    ...sheetParts,
  ];
}

// ---------------------------------------------------------------------------------------------
// PowerPoint

export interface Slide {
  /** The page as a picture, placed within the slide (points). */
  picture: Picture;
  left: number;
  top: number;
  /** The page's words: kept in a text box behind the picture, so they can be searched. */
  text: string;
}

export interface PptxInput { title: string; created: Date; width: number; height: number; slides: Slide[] }

/** PowerPoint's slide size limits: 1 inch to 56 inches a side. */
export const slideSide = (points: number) => Math.min(4032, Math.max(72, Number.isFinite(points) ? points : 720));

/** Writes a PowerPoint deck: one blank slide per page, each with its picture. */
export function pptx({ title, created, width, height, slides }: PptxInput): Part[] {
  const cx = emu(slideSide(width)), cy = emu(slideSide(height));
  const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  const pml = `xmlns:a="${ns.a}" xmlns:r="${ns.r}" xmlns:p="${ns.p}"`;
  const parts: Part[] = [];
  const overrides: [string, string][] = [
    ["ppt/slideMasters/slideMaster1.xml", types.slideMaster],
    ["ppt/slideLayouts/slideLayout1.xml", types.slideLayout],
    ["ppt/theme/theme1.xml", types.theme],
    ["ppt/presProps.xml", types.presProps],
    ["ppt/viewProps.xml", types.viewProps],
    ["ppt/tableStyles.xml", types.tableStyles],
  ];
  slides.forEach((slide, index) => {
    const number = index + 1;
    const path = `ppt/slides/slide${number}.xml`;
    overrides.push([path, types.slide]);
    const picCx = emu(slide.picture.width), picCy = emu(slide.picture.height);
    const off = `<a:off x="${emu(slide.left)}" y="${emu(slide.top)}"/>`;
    const paragraphs = slide.text.split("\n").map((line) =>
      `<a:p><a:r><a:rPr lang="en-IN" sz="100" dirty="0"/><a:t>${xmlText(line)}</a:t></a:r></a:p>`).join("") || '<a:p><a:endParaRPr lang="en-IN" sz="100"/></a:p>';
    const textBox = slide.text.trim()
      ? `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Page text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm>${off}<a:ext cx="${picCx}" cy="${picCy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
        `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`
      : "";
    const description = slide.text.replace(/\s+/g, " ").trim().slice(0, 1000);
    const picture = `<p:pic><p:nvPicPr><p:cNvPr id="3" name="Page ${number}"${description ? ` descr="${xmlText(description)}"` : ""}/>` +
      '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
      '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
      `<p:spPr><a:xfrm>${off}<a:ext cx="${picCx}" cy="${picCy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    parts.push(
      { path, data: head + `<p:sld ${pml}><p:cSld><p:spTree>${group}${textBox}${picture}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>` },
      { path: `ppt/slides/_rels/slide${number}.xml.rels`, data: relationships([
        { id: "rId1", type: relTypes.slideLayout, target: "../slideLayouts/slideLayout1.xml" },
        { id: "rId2", type: relTypes.image, target: `../media/image${number}.${slide.picture.type}` },
      ]) },
      { path: `ppt/media/image${number}.${slide.picture.type}`, data: slide.picture.data },
    );
  });

  const presentation = head + `<p:presentation ${pml}>` +
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    (slides.length ? `<p:sldIdLst>${slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 6}"/>`).join("")}</p:sldIdLst>` : "") +
    `<p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const presentationRels = relationships([
    { id: "rId1", type: relTypes.slideMaster, target: "slideMasters/slideMaster1.xml" },
    { id: "rId2", type: relTypes.theme, target: "theme/theme1.xml" },
    { id: "rId3", type: relTypes.presProps, target: "presProps.xml" },
    { id: "rId4", type: relTypes.viewProps, target: "viewProps.xml" },
    { id: "rId5", type: relTypes.tableStyles, target: "tableStyles.xml" },
    ...slides.map((_, index) => ({ id: `rId${index + 6}`, type: relTypes.slide, target: `slides/slide${index + 1}.xml` })),
  ]);
  const colourMap = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" ' +
    'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
  const master = head + `<p:sldMaster ${pml}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${group}</p:spTree></p:cSld>` +
    `<p:clrMap ${colourMap}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
  const layout = head + `<p:sldLayout ${pml} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${group}</p:spTree></p:cSld>` +
    "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>";

  return [
    ...packageParts("ppt/presentation.xml", types.presentation, title, created, overrides, slides.length > 0),
    { path: "ppt/presentation.xml", data: presentation },
    { path: "ppt/_rels/presentation.xml.rels", data: presentationRels },
    { path: "ppt/slideMasters/slideMaster1.xml", data: master },
    { path: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: relationships([
      { id: "rId1", type: relTypes.slideLayout, target: "../slideLayouts/slideLayout1.xml" },
      { id: "rId2", type: relTypes.theme, target: "../theme/theme1.xml" },
    ]) },
    { path: "ppt/slideLayouts/slideLayout1.xml", data: layout },
    { path: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: relationships([
      { id: "rId1", type: relTypes.slideMaster, target: "../slideMasters/slideMaster1.xml" },
    ]) },
    { path: "ppt/theme/theme1.xml", data: theme() },
    { path: "ppt/presProps.xml", data: head + `<p:presentationPr ${pml}/>` },
    { path: "ppt/viewProps.xml", data: head + `<p:viewPr ${pml}><p:normalViewPr/><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>` },
    { path: "ppt/tableStyles.xml", data: head + `<a:tblStyleLst xmlns:a="${ns.a}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>` },
    ...parts,
  ];
}

/** A plain theme: the colours, fonts and the three-of-each fill, line and effect styles a theme must have. */
function theme() {
  const colour = (name: string, value: string) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (width: number) => `<a:ln w="${width}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`;
  return head + `<a:theme xmlns:a="${ns.a}" name="Plain"><a:themeElements>` +
    '<a:clrScheme name="Plain"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
    colour("dk2", "1A1B4B") + colour("lt2", "F7F7F8") + colour("accent1", "4A63E7") + colour("accent2", "FFB020") +
    colour("accent3", "12805C") + colour("accent4", "8A4FD8") + colour("accent5", "E0553D") + colour("accent6", "555A6E") +
    colour("hlink", "0563C1") + colour("folHlink", "954F72") + "</a:clrScheme>" +
    '<a:fontScheme name="Plain"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface="Nirmala UI"/></a:majorFont>' +
    '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface="Nirmala UI"/></a:minorFont></a:fontScheme>' +
    `<a:fmtScheme name="Plain"><a:fillStyleLst>${solid}${solid}${solid}</a:fillStyleLst>` +
    `<a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
    "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>" +
    `<a:bgFillStyleLst>${solid}${solid}${solid}</a:bgFillStyleLst></a:fmtScheme>` +
    "</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>";
}

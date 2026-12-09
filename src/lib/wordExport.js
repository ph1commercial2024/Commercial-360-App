// Builds a real .docx from the generated RFA document HTML, for editing in Microsoft Word.
// The HTML travels inside the .docx as an "alternative format chunk" (altChunk): Word converts it into
// normal, editable Word content when the file is opened, and saving in Word keeps it as plain Word.
import PizZip from "pizzip";
import { htmlEsc } from "./html.js";

const xmlEsc = (t) => String(t ?? "").replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);

// Word's HTML import does not understand flexbox, absolute positioning or page "cards",
// so the export uses its own simple styles. Sizes match the printed package.
export const WORD_CSS = `
  body{font-family:Arial,sans-serif;font-size:9.5px;color:#111}
  table{border-collapse:collapse}
  h1.dt{font-size:11px;font-weight:bold;text-transform:uppercase;text-align:center;margin:0 0 7px}
  h2.dt{font-size:10.5px;font-weight:bold;text-transform:uppercase;text-align:center;margin:0 0 4px}
  .ntbl{width:100%;margin:8px 0}
  .ntbl th,.ntbl td{border:1px solid #888;padding:4px 8px;font-size:9px}
  .ptbl{width:100%;font-size:9px;margin:5px 0}
  .ptbl th,.ptbl td{border:1px solid #ccc;padding:3px 6px;vertical-align:top}
  .ptbl th{background:#FDF1EF;font-weight:bold}
  ol{margin:5px 0;line-height:1.65}
  .vt{width:100%;font-size:9.5px;margin:8px 0}
  .vt th,.vt td{border:1px solid #ccc;padding:3px 5px;vertical-align:top}
  .vt thead th{background:#FDF1EF;font-weight:bold;text-align:center}
  .rl{background:#f6f6f6;font-weight:bold;width:140px}
  .awd{background:#FEF3C7;font-weight:bold}
  .vt thead th.awd{background:#FDE68A;color:#78350F}
  .sh td{background:#FDF1EF;color:#ED6055;font-weight:bold;text-align:center;font-size:8px;text-transform:uppercase}
  .rec{margin:10px 0}
  .sec-hdr{font-weight:bold;font-size:9.5px;text-transform:uppercase;border-bottom:1.5px solid #ED6055;padding-bottom:3px;margin:11px 0 7px}
  .apptbl{width:100%}
  .attbl{font-size:9.5px}
  .attbl td,.attbl th{border:1px solid #ccc;padding:3px 7px}
`;

// Letterhead as a table (Word ignores the on-screen flex layout). logo: data: URI or "".
export function wordLetterhead({ logo, company, noaNumber, reference }) {
  return `<table style="width:100%;border-bottom:2px solid #ED6055;margin-bottom:14px"><tr>
    <td style="vertical-align:middle;padding-bottom:8px">${logo ? `<img src="${xmlEsc(logo)}" height="42" style="height:42px" />&nbsp;&nbsp;` : ""}<b style="font-size:9px">${company || ""}</b></td>
    <td style="vertical-align:middle;text-align:right;font-size:8px;color:#555;padding-bottom:8px">${noaNumber ? `${noaNumber}<br/>` : ""}${reference ? `Reference: ${reference}` : ""}</td>
  </tr></table>`;
}

// Word drops empty <div>s, so the signature line (an empty div with a top border) is turned into
// a bordered paragraph Word keeps.
export function wordify(html) {
  return String(html)
    // Word fetches remote images/links when it opens a file (outside the browser sandbox), so drop
    // anything that could reach out: active elements, and src/href that are not inline images or https
    .replace(/<(script|iframe|object|embed|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(link|meta|base|script|iframe|object|embed)\b[^>]*>/gi, "")
    .replace(/\s(src|href)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (m, attr, val) => {
      const v = val.replace(/^["']|["']$/g, "").trim();
      return /^data:image\//i.test(v) || /^https:\/\//i.test(v) ? m : "";
    })
    // Word reads the valign attribute more reliably than CSS, so signature blocks line up at the top
    .replace(/<td style="([^"]*vertical-align:top[^"]*)"/g, '<td valign="top" style="$1"')
    // Word pushes a table's top margin into its first cell only, which shifts that cell down;
    // use a spacer paragraph instead
    .replace(/<table\b([^>]*?)\sstyle="([^"]*?)margin-top:(\d+)px;?([^"]*)"/g,
      (m, pre, a, px, b) => `<p style="margin:0;line-height:${px}px;font-size:2px">&nbsp;</p><table${pre} style="${a}${b}"`)
    // Word drops empty <div>s, so the signature line becomes a bordered paragraph Word keeps
    // (the editor may have put a <br> or spaces inside it)
    .replace(/<div style="border-top:\s*1px solid (?:#333|rgb\(51, 51, 51\));\s*margin:\s*34px 10px 4px;?">(?:\s|<br\s*\/?>)*<\/div>/g,
      '<p style="margin:30px 10px 3px;border-top:1px solid #333;font-size:2px;line-height:2px">&nbsp;</p>');
}

// Starts a part on a new page. A page-break-before paragraph inside the part (rather than a separate
// Word page-break paragraph between parts) avoids a blank page when the previous part fills its page.
const PAGE_BREAK = '<p style="page-break-before:always;margin:0;font-size:1px;line-height:1px">&nbsp;</p>';
// Word always adds a paragraph after a closing table; at normal size it can spill onto its own page
// when the table (e.g. the signatures) ends at the page bottom. A 1px paragraph at the end takes its place.
const PART_END = '<p style="margin:0;font-size:1px;line-height:1px">&nbsp;</p>';

const pageHtml = (p, title, newPage) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${htmlEsc(title)}</title><style>${WORD_CSS}</style></head><body>${newPage ? PAGE_BREAK : ""}${wordify(p)}${PART_END}</body></html>`;

// pages: HTML strings (user text already escaped). Each page becomes its own HTML part, each after
// the first starting on a new page.
export function pagesToDocx(pages, { title = "Document", asBlob = typeof Blob !== "undefined" } = {}) {
  const zip = new PizZip();
  zip.file("[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="htm" ContentType="text/html"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file("_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  const rels = pages.map((_, i) =>
    `  <Relationship Id="chunk${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="page${i + 1}.htm"/>`).join("\n");
  zip.file("word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${rels}
</Relationships>`);
  const body = pages.map((_, i) => `    <w:altChunk r:id="chunk${i + 1}"/>`).join("\n");
  // A4 portrait, about 14 mm side margins (twips: 1 mm ≈ 56.7)
  zip.file("word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
${body}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="907" w:right="794" w:bottom="907" w:left="794" w:header="454" w:footer="454" w:gutter="0"/></w:sectPr>
  </w:body>
</w:document>`);
  pages.forEach((p, i) => zip.file(`word/page${i + 1}.htm`, "\ufeff" + pageHtml(p, title, i > 0)));
  return zip.generate({ type: asBlob ? "blob" : "uint8array", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", compression: "DEFLATE" });
}

export const docxFileName = (rfaNumber, noaNumber, rev) =>
  `${[rfaNumber || "RFA", (noaNumber || "").trim(), rev === "DRAFT" ? "DRAFT" : rev ? `v${rev}` : ""].filter(Boolean).join(" ").replace(/[\\/:*?"<>|]+/g, "-")} - Procurement Package.docx`;

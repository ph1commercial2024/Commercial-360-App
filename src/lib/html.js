// Text that goes into generated HTML documents and emails is escaped so it always prints as plain text.
export const htmlEsc = (t) => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Escapes every string inside plain objects/arrays; numbers, booleans, null and other objects stay as they are.
export const escDeep = (v) => typeof v === "string" ? htmlEsc(v)
  : Array.isArray(v) ? v.map(escDeep)
  : v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, escDeep(x)]))
  : v;

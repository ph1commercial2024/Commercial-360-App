// Direct RFA (no PR) rules and the signatory matrix for RFA documents.
// Pure functions only, so they can be tested without the app.

export const DEFAULT_SIGNATORIES = {
  threshold: 500000,
  dcHead:      { name: 'Charles Perri Hari', title: 'AVP, Design and Construction Head' },
  financeHead: { name: 'Michele Zabal',      title: 'Finance Head' },
  president:   { name: 'Ma. Gilda Alcantara', title: 'President' },
};

const person = (p, d) => ({
  name:  typeof p?.name === 'string' && p.name.trim() ? p.name.trim() : d.name,
  title: typeof p?.title === 'string' && p.title.trim() ? p.title.trim() : d.title,
});

// settings.value for key "rfa_signatories" (JSON text) → full settings object
export function parseSignatorySettings(raw) {
  let s = null;
  try { s = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { s = null; }
  if (!s || typeof s !== 'object') return { ...DEFAULT_SIGNATORIES };
  const t = Number(s.threshold);
  return {
    threshold:   Number.isFinite(t) && t > 0 ? t : DEFAULT_SIGNATORIES.threshold,
    dcHead:      person(s.dcHead, DEFAULT_SIGNATORIES.dcHead),
    financeHead: person(s.financeHead, DEFAULT_SIGNATORIES.financeHead),
    president:   person(s.president, DEFAULT_SIGNATORIES.president),
  };
}

// Up to the threshold: D&C endorses, Finance approves.
// Above it: D&C and Finance endorse, President approves.
export function buildSignatories({ amount, settings, preparer, reviewer }) {
  const s = settings || DEFAULT_SIGNATORIES;
  // compare at centavo precision so a VAT-computed 499,999.9984 is not pushed over the limit
  const high = Math.round((Number(amount) || 0) * 100) / 100 > s.threshold;
  const list = [
    { role: 'Prepared by', name: preparer?.name || '', title: preparer?.title || 'Commercial Officer' },
    { role: 'Reviewed by', name: reviewer?.name || '', title: reviewer?.title || 'Commercial Manager' },
    { role: 'Endorsed for Approval by', ...s.dcHead },
  ];
  if (high) list.push({ role: 'Endorsed for Approval by', ...s.financeHead });
  list.push({ role: 'Approved by', ...(high ? s.president : s.financeHead) });
  return list;
}

// Put the list into the generate-form fields. endorsed2 is the second endorser (above the threshold);
// approvedBy1 is the final approver; approvedBy2 is no longer used and is cleared.
export function applySignatories(gf, list) {
  const [prep, rev, end1, ...rest] = list;
  const approver = rest[rest.length - 1];
  const end2 = rest.length > 1 ? rest[0] : null;
  return {
    ...gf,
    preparedByName: prep?.name || '', preparedByTitle: prep?.title || '',
    reviewedByName: rev?.name || '',  reviewedByTitle: rev?.title || '',
    endorsedByName: end1?.name || '', endorsedByTitle: end1?.title || '',
    endorsed2ByName: end2?.name || '', endorsed2ByTitle: end2?.title || '',
    approvedBy1Name: approver?.name || '', approvedBy1Title: approver?.title || '',
    approvedBy2Name: '', approvedBy2Title: '',
  };
}

// The client-side signature blocks to print, in order. Optional rows only when filled
// (approvedBy2 is kept for packages generated before the matrix existed).
export function signatoryBlocks(gf) {
  const rows = [
    { role: 'Prepared by', name: gf.preparedByName, title: gf.preparedByTitle },
    { role: 'Reviewed by', name: gf.reviewedByName, title: gf.reviewedByTitle },
    { role: 'Endorsed for Approval by', name: gf.endorsedByName, title: gf.endorsedByTitle },
  ];
  if ((gf.endorsed2ByName || '').trim()) rows.push({ role: 'Endorsed for Approval by', name: gf.endorsed2ByName, title: gf.endorsed2ByTitle });
  rows.push({ role: 'Approved by', name: gf.approvedBy1Name, title: gf.approvedBy1Title });
  if ((gf.approvedBy2Name || '').trim()) rows.push({ role: 'Approved by', name: gf.approvedBy2Name, title: gf.approvedBy2Title });
  return rows;
}

export const isAccredited = v => v?.status === 'Accredited';

// Accredited vendors always; a vendor registered from an RFA only until its first award.
export function canAwardVendor(vendor, priorAwards) {
  if (isAccredited(vendor)) return true;
  return !!vendor?.registered_via_rfa && (Number(priorAwards) || 0) < 1;
}

// Vendor dropdown for a Direct RFA. awardCounts: { [vendorId]: awards on OTHER RFAs }.
// keepIds: vendor ids already in this RFA's slots (kept so a saved RFA never loses its vendors).
export function directVendorOptions(vendorList, awardCounts, keepIds) {
  const keep = new Set((keepIds || []).map(String));
  return (vendorList || [])
    .filter(v => isAccredited(v) || v.registered_via_rfa || keep.has(String(v.id)))
    .map(v => ({ ...v, disabled: !keep.has(String(v.id)) && !canAwardVendor(v, awardCounts?.[v.id]) }));
}

// Last NOA number used in issued documents (newest first), as a hint for manual numbering.
export function lastNoaNumber(docs) {
  const sorted = [...(docs || [])].sort((a, b) => String(b.issued_at || '').localeCompare(String(a.issued_at || '')));
  for (const d of sorted) {
    const n = d?.gen_form_snapshot?.noaNumber;
    if (typeof n === 'string' && n.trim()) return n.trim();
  }
  return '';
}

export function directStartMissing(f) {
  const miss = [];
  if (!f.projectId) miss.push('Project');
  if (!(f.description || '').trim()) miss.push('Works description');
  if (!f.startDate) miss.push('Target start');
  if (!f.endDate) miss.push('Target end');
  if (!miss.length && f.endDate < f.startDate) miss.push('Target end must be on or after the target start');
  return miss;
}

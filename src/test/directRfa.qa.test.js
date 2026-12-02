// QA edge cases for the Direct RFA helpers. A mutation harness runs this file against a COPY of the
// sources through a vitest config (outside the repo) that aliases ../lib/*.js to the copy.
import { describe, it, expect } from 'vitest';
import * as lib from '../lib/directRfa.js';
import * as html from '../lib/html.js';
const { buildSignatories, canAwardVendor, directVendorOptions, lastNoaNumber, directStartMissing, applySignatories, signatoryBlocks, parseSignatorySettings, DEFAULT_SIGNATORIES } = lib;
const { htmlEsc, escDeep } = html;

const prep = { name: 'P', title: 'CO' }, rev = { name: 'R', title: 'CM' };
const roles = (amount, s = DEFAULT_SIGNATORIES) => buildSignatories({ amount, settings: s, preparer: prep, reviewer: rev });

describe('QA: signatory matrix boundaries', () => {
  it('guard: the module loaded and exports what the tests use', () => {
    expect(typeof buildSignatories).toBe('function');
    expect(DEFAULT_SIGNATORIES.threshold).toBe(500000);
  });
  it('exactly 500,000 is the LOWER band (5 rows total = 4 rows, Finance approves)', () => {
    const l = roles(500000);
    expect(l).toHaveLength(4);
    expect(l[3]).toMatchObject({ role: 'Approved by', name: 'Michele Zabal' });
  });
  it('500,000.01 is the HIGHER band: two endorsers, President approves', () => {
    const l = roles(500000.01);
    expect(l).toHaveLength(5);
    expect(l.filter(x => x.role === 'Endorsed for Approval by').map(x => x.name)).toEqual(['Charles Perri Hari', 'Michele Zabal']);
    expect(l[4]).toMatchObject({ role: 'Approved by', name: 'Ma. Gilda Alcantara' });
  });
  it('500,000.004 rounds to 500,000.00 and stays in the lower band', () => {
    expect(roles(500000.004)).toHaveLength(4);
  });
  it('a custom threshold from settings is honoured', () => {
    const s = parseSignatorySettings(JSON.stringify({ threshold: 100 }));
    expect(roles(100, s)).toHaveLength(4);
    expect(roles(101, s)).toHaveLength(5);
  });
  it('threshold of 0 or negative or text falls back to 500,000', () => {
    for (const t of [0, -5, 'abc', null]) expect(parseSignatorySettings({ threshold: t }).threshold).toBe(500000);
  });
  it('NaN / undefined / string amounts do not crash and use the lower band', () => {
    for (const a of [NaN, undefined, null, 'x']) expect(roles(a)).toHaveLength(4);
  });
  it('a string amount above the limit counts as above', () => {
    expect(roles('600000')).toHaveLength(5);
  });
  it('round trip: high band -> form fields -> printed rows keeps both endorsers and one approver', () => {
    const gf = applySignatories({}, roles(900000));
    const blocks = signatoryBlocks(gf);
    expect(blocks.map(b => b.role)).toEqual(['Prepared by', 'Reviewed by', 'Endorsed for Approval by', 'Endorsed for Approval by', 'Approved by']);
    expect(blocks[4].name).toBe('Ma. Gilda Alcantara');
  });
  it('switching from high to low band clears the second endorser (no stale name)', () => {
    const high = applySignatories({}, roles(900000));
    const low = applySignatories(high, roles(1000));
    expect(low.endorsed2ByName).toBe('');
    expect(signatoryBlocks(low)).toHaveLength(4);
  });
  it('a leftover second approver from an older package is cleared, not printed', () => {
    const gf = applySignatories({ approvedBy2Name: 'Legacy Person', approvedBy2Title: 'Old' }, roles(1000));
    expect(gf.approvedBy2Name).toBe('');
    expect(signatoryBlocks(gf).map(b => b.name)).not.toContain('Legacy Person');
  });
  it('blank names in settings fall back to defaults instead of printing a blank signatory', () => {
    const s = parseSignatorySettings({ dcHead: { name: '   ', title: '' } });
    expect(s.dcHead).toEqual(DEFAULT_SIGNATORIES.dcHead);
  });
});

describe('QA: award-once rule', () => {
  const reg = { id: 7, status: 'Draft', registered_via_rfa: true };
  it('registered vendor: 0 prior awards ok, 1 prior award blocked, undefined treated as 0', () => {
    expect(canAwardVendor(reg, 0)).toBe(true);
    expect(canAwardVendor(reg, undefined)).toBe(true);
    expect(canAwardVendor(reg, 1)).toBe(false);
    expect(canAwardVendor(reg, 5)).toBe(false);
  });
  it('a plain unaccredited vendor (not registered via RFA) is never awardable', () => {
    expect(canAwardVendor({ id: 1, status: 'Draft' }, 0)).toBe(false);
  });
  it('accredited vendors are unlimited', () => {
    expect(canAwardVendor({ status: 'Accredited' }, 99)).toBe(true);
  });
  it('dropdown: hides unaccredited non-RFA vendors, disables used-once, keeps the RFA own vendor enabled', () => {
    const list = [{ id: 1, status: 'Accredited' }, { id: 2, status: 'Draft' }, { ...reg }, { id: 8, status: 'Draft', registered_via_rfa: true }];
    const o = directVendorOptions(list, { 7: 1 }, []);
    expect(o.map(x => x.id)).toEqual([1, 7, 8]);
    expect(o.find(x => x.id === 7).disabled).toBe(true);
    expect(o.find(x => x.id === 8).disabled).toBe(false);
    const own = directVendorOptions(list, { 7: 1 }, ['7']);
    expect(own.find(x => x.id === 7).disabled).toBe(false);
  });
  it('dropdown keeps an already-selected non-qualifying vendor so saved RFAs never lose it', () => {
    const o = directVendorOptions([{ id: 2, status: 'Draft' }], {}, [2]);
    expect(o).toHaveLength(1);
  });
  it('dropdown with null inputs returns an empty list', () => {
    expect(directVendorOptions(null, null, null)).toEqual([]);
  });
});

describe('QA: NOA hint and start-form validation', () => {
  it('uses the newest document with a non-blank NOA, skipping blank ones', () => {
    const docs = [
      { issued_at: '2026-01-01', gen_form_snapshot: { noaNumber: 'OLD' } },
      { issued_at: '2026-03-01', gen_form_snapshot: { noaNumber: '   ' } },
      { issued_at: '2026-02-01', gen_form_snapshot: { noaNumber: ' NEW-5 ' } },
      { issued_at: '2026-04-01', gen_form_snapshot: null },
    ];
    expect(lastNoaNumber(docs)).toBe('NEW-5');
  });
  it('does not mutate the input array order', () => {
    const docs = [{ issued_at: '1', gen_form_snapshot: { noaNumber: 'A' } }, { issued_at: '2', gen_form_snapshot: { noaNumber: 'B' } }];
    lastNoaNumber(docs);
    expect(docs[0].gen_form_snapshot.noaNumber).toBe('A');
  });
  const ok = { projectId: '3', description: 'x', startDate: '2026-12-10', endDate: '2026-12-10' };
  it('same start and end date is allowed', () => { expect(directStartMissing(ok)).toEqual([]); });
  it('end one day before start is rejected', () => {
    expect(directStartMissing({ ...ok, endDate: '2026-12-09' })).toHaveLength(1);
  });
  it('whitespace-only description is missing; missing project is listed first', () => {
    expect(directStartMissing({ ...ok, description: '   ', projectId: '' })).toEqual(['Project', 'Works description']);
  });
});

describe('QA: HTML escaping', () => {
  it('guard: escaping actually changes dangerous input', () => {
    expect(htmlEsc('<b>')).not.toBe('<b>');
  });
  it('escapes all five characters, including both quote types', () => {
    expect(htmlEsc(`<a href="x" onclick='y'>&`)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;');
  });
  it('does not double-escape twice-passed text incorrectly: & becomes &amp; once per pass', () => {
    expect(htmlEsc('&amp;')).toBe('&amp;amp;');
  });
  it('null and undefined become an empty string, numbers become text', () => {
    expect(htmlEsc(null)).toBe(''); expect(htmlEsc(undefined)).toBe(''); expect(htmlEsc(0)).toBe('0');
  });
  it('escDeep reaches arrays inside objects and leaves Date and class instances alone', () => {
    const d = new Date(0);
    const out = escDeep({ a: ['<i>', { b: '<u>' }], d, n: 1, z: null });
    expect(out.a[0]).toBe('&lt;i&gt;'); expect(out.a[1].b).toBe('&lt;u&gt;');
    expect(out.d).toBe(d); expect(out.n).toBe(1); expect(out.z).toBeNull();
  });
});

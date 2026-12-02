import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SIGNATORIES, parseSignatorySettings, buildSignatories, applySignatories, signatoryBlocks,
  canAwardVendor, directVendorOptions, lastNoaNumber, directStartMissing, isAccredited,
} from '../lib/directRfa.js';

const prep = { name: 'Ana Officer', title: 'Commercial Officer' };
const rev = { name: 'Ben Manager', title: 'Commercial Manager' };

describe('signatories by award amount', () => {
  it('defaults match what the user gave', () => {
    expect(DEFAULT_SIGNATORIES.threshold).toBe(500000);
    expect(DEFAULT_SIGNATORIES.dcHead.name).toBe('Charles Perri Hari');
    expect(DEFAULT_SIGNATORIES.financeHead.name).toBe('Michele Zabal');
    expect(DEFAULT_SIGNATORIES.president.name).toBe('Ma. Gilda Alcantara');
  });

  it('up to the threshold: D&C endorses, Finance approves', () => {
    const s = buildSignatories({ amount: 500000, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev });
    expect(s.map(x => x.role)).toEqual(['Prepared by', 'Reviewed by', 'Endorsed for Approval by', 'Approved by']);
    expect(s[0].name).toBe('Ana Officer');
    expect(s[1].name).toBe('Ben Manager');
    expect(s[2].name).toBe('Charles Perri Hari');
    expect(s[3].name).toBe('Michele Zabal');
  });

  it('above the threshold: D&C and Finance endorse, President approves', () => {
    const s = buildSignatories({ amount: 500000.01, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev });
    expect(s.map(x => x.role)).toEqual(['Prepared by', 'Reviewed by', 'Endorsed for Approval by', 'Endorsed for Approval by', 'Approved by']);
    expect(s[3].name).toBe('Michele Zabal');
    expect(s[4].name).toBe('Ma. Gilda Alcantara');
    expect(s[4].title).toBe('President');
  });

  it('rounds to centavos before comparing', () => {
    expect(buildSignatories({ amount: 499999.9984, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev })).toHaveLength(4);
    expect(buildSignatories({ amount: 500000.006, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev })).toHaveLength(5);
  });

  it('a zero or missing amount uses the lower band', () => {
    expect(buildSignatories({ amount: undefined, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev })).toHaveLength(4);
  });

  it('settings JSON overrides names but keeps missing parts', () => {
    const s = parseSignatorySettings(JSON.stringify({ financeHead: { name: 'New Head' } }));
    expect(s.financeHead).toEqual({ name: 'New Head', title: DEFAULT_SIGNATORIES.financeHead.title });
    expect(s.dcHead).toEqual(DEFAULT_SIGNATORIES.dcHead);
    expect(s.threshold).toBe(500000);
  });

  it('bad settings fall back to defaults', () => {
    expect(parseSignatorySettings('not json')).toEqual(DEFAULT_SIGNATORIES);
    expect(parseSignatorySettings(null)).toEqual(DEFAULT_SIGNATORIES);
    expect(parseSignatorySettings(JSON.stringify({ threshold: -5 })).threshold).toBe(500000);
  });

  it('applySignatories fills the form fields and clears the old second approver', () => {
    const list = buildSignatories({ amount: 900000, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev });
    const gf = applySignatories({ approvedBy2Name: 'Old', approvedBy2Title: 'Old T', clientCompany: 'X' }, list);
    expect(gf.clientCompany).toBe('X');
    expect(gf.endorsedByName).toBe('Charles Perri Hari');
    expect(gf.endorsed2ByName).toBe('Michele Zabal');
    expect(gf.approvedBy1Name).toBe('Ma. Gilda Alcantara');
    expect(gf.approvedBy2Name).toBe('');
  });

  it('applySignatories in the lower band leaves the second endorser empty', () => {
    const list = buildSignatories({ amount: 100, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev });
    const gf = applySignatories({ endorsed2ByName: 'stale' }, list);
    expect(gf.endorsed2ByName).toBe('');
    expect(gf.approvedBy1Name).toBe('Michele Zabal');
  });

  it('signatoryBlocks lists only filled optional rows, in order', () => {
    const low = applySignatories({}, buildSignatories({ amount: 1, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev }));
    expect(signatoryBlocks(low).map(b => b.role)).toEqual(['Prepared by', 'Reviewed by', 'Endorsed for Approval by', 'Approved by']);
    const high = applySignatories({}, buildSignatories({ amount: 1e6, settings: DEFAULT_SIGNATORIES, preparer: prep, reviewer: rev }));
    expect(signatoryBlocks(high).map(b => b.name)).toEqual(['Ana Officer', 'Ben Manager', 'Charles Perri Hari', 'Michele Zabal', 'Ma. Gilda Alcantara']);
    // old packages that used a second approver still print it
    expect(signatoryBlocks({ ...low, approvedBy2Name: 'Legacy', approvedBy2Title: 'President' }).at(-1).name).toBe('Legacy');
  });
});

describe('vendors on a Direct RFA', () => {
  const list = [
    { id: 1, full_name: 'Acc Co', status: 'Accredited' },
    { id: 2, full_name: 'New Co', status: 'Draft', registered_via_rfa: true },
    { id: 3, full_name: 'Draft Co', status: 'Draft' },
    { id: 4, full_name: 'Used Co', status: 'Draft', registered_via_rfa: true },
  ];
  const awards = { 4: 1 };

  it('accredited vendors can always be awarded', () => {
    expect(isAccredited(list[0])).toBe(true);
    expect(canAwardVendor(list[0], 7)).toBe(true);
  });

  it('a vendor registered from an RFA can be awarded once', () => {
    expect(canAwardVendor(list[1], 0)).toBe(true);
    expect(canAwardVendor(list[1], 1)).toBe(false);
  });

  it('options: accredited + registered-from-RFA; others hidden; used-once ones disabled', () => {
    const opts = directVendorOptions(list, awards, []);
    expect(opts.map(o => o.id)).toEqual([1, 2, 4]);
    expect(opts.find(o => o.id === 4).disabled).toBe(true);
    expect(opts.find(o => o.id === 2).disabled).toBe(false);
  });

  it('a vendor already chosen in this RFA stays listed even if it no longer qualifies', () => {
    const opts = directVendorOptions(list, awards, ['3', '4']);
    expect(opts.map(o => o.id)).toEqual([1, 2, 3, 4]);
    expect(opts.find(o => o.id === 4).disabled).toBe(false);
  });
});

describe('NOA number hint', () => {
  it('returns the number from the most recently issued document', () => {
    const docs = [
      { issued_at: '2026-01-02T00:00:00Z', gen_form_snapshot: { noaNumber: 'NOA-2026-007' } },
      { issued_at: '2026-03-01T00:00:00Z', gen_form_snapshot: { noaNumber: 'NOA-2026-012' } },
      { issued_at: '2026-04-01T00:00:00Z', gen_form_snapshot: {} },
    ];
    expect(lastNoaNumber(docs)).toBe('NOA-2026-012');
  });
  it('empty when none', () => { expect(lastNoaNumber([])).toBe(''); expect(lastNoaNumber(null)).toBe(''); });
});

describe('Direct RFA start form', () => {
  const ok = { projectId: '6', description: 'Site works', startDate: '2027-01-10', endDate: '2027-03-01' };
  it('complete form has nothing missing', () => { expect(directStartMissing(ok)).toEqual([]); });
  it('lists each missing field', () => {
    expect(directStartMissing({})).toEqual(['Project', 'Works description', 'Target start', 'Target end']);
  });
  it('end before start is flagged', () => {
    expect(directStartMissing({ ...ok, endDate: '2027-01-01' })).toEqual(['Target end must be on or after the target start']);
  });
  it('blank-only description counts as missing', () => {
    expect(directStartMissing({ ...ok, description: '   ' })).toEqual(['Works description']);
  });
});

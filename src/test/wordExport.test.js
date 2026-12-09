import { describe, it, expect } from 'vitest';
import PizZip from 'pizzip';
import { pagesToDocx, wordLetterhead, wordify, docxFileName } from '../lib/wordExport.js';

describe('Word export of the RFA package', () => {
  const bytes = pagesToDocx(['<p>NOA</p>', '<p>Agreement</p>', '<p>Term Sheet</p>'], { title: 'RFA <x>', asBlob: false });
  const zip = new PizZip(bytes);

  it('builds a valid .docx package, one HTML part per document', () => {
    for (const f of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/page1.htm', 'word/page2.htm', 'word/page3.htm'])
      expect(zip.file(f), f).toBeTruthy();
    expect(zip.file('[Content_Types].xml').asText()).toContain('Extension="htm" ContentType="text/html"');
    expect(zip.file('word/_rels/document.xml.rels').asText().match(/relationships\/aFChunk/g)).toHaveLength(3);
    expect(zip.file('word/page3.htm').asText()).toContain('Term Sheet');
    expect(zip.file('word/page1.htm').asText()).toContain('<title>RFA &lt;x&gt;</title>');
  });

  it('puts the documents in order, each after the first starting on a new page', () => {
    const doc = zip.file('word/document.xml').asText();
    // no separate page-break paragraphs: they add a blank page when a document fills its page
    expect(doc).not.toContain('w:br');
    expect(zip.file('word/page1.htm').asText()).not.toContain('page-break-before');
    for (const f of ['word/page2.htm', 'word/page3.htm'])
      expect(zip.file(f).asText()).toMatch(/<body><p style="page-break-before:always/);
    // a part ending in a table (signatures) must end with a 1px paragraph, or Word adds a blank page
    for (const f of ['word/page1.htm', 'word/page2.htm', 'word/page3.htm'])
      expect(zip.file(f).asText()).toMatch(/<p style="margin:0;font-size:1px;line-height:1px">&nbsp;<\/p><\/body>/);
    expect(doc.indexOf('chunk1')).toBeLessThan(doc.indexOf('chunk2'));
    expect(doc.indexOf('chunk2')).toBeLessThan(doc.indexOf('chunk3'));
    expect(doc.trim().startsWith('<?xml')).toBe(true);
  });

  it('keeps signature lines (Word drops empty divs)', () => {
    const out = wordify('<td><div style="border-top:1px solid #333;margin:34px 10px 4px"></div><div>Name</div></td>');
    expect(out).not.toContain('<div style="border-top');
    expect(out).toContain('<p style="margin:30px 10px 3px;border-top:1px solid #333');
  });

  it('moves a table top margin into a spacer paragraph', () => {
    expect(wordify('<table style="width:100%;border-collapse:collapse;margin-top:20px"><tr></tr></table>'))
      .toBe('<p style="margin:0;line-height:20px;font-size:2px">&nbsp;</p><table style="width:100%;border-collapse:collapse;"><tr></tr></table>');
  });

  it('removes anything Word could fetch from outside', () => {
    const out = wordify('<p>ok</p><img src="http://evil.example/x.png"><img src="\\\\host\\share\\x.png"><link href="http://x"><script>alert(1)</script><img src="data:image/png;base64,AA"><a href="https://ok.example">l</a><iframe src="https://x"></iframe>');
    expect(out).not.toMatch(/evil|host|<link|<script|alert|<iframe/);
    expect(out).toContain('src="data:image/png;base64,AA"');
    expect(out).toContain('href="https://ok.example"');
  });

  it('handles tables whose class comes before style', () => {
    expect(wordify('<table class="ptbl" style="margin-top:6px">')).toBe('<p style="margin:0;line-height:6px;font-size:2px">&nbsp;</p><table class="ptbl" style="">');
  });

  it('keeps a signature line the editor put a <br> into', () => {
    expect(wordify('<div style="border-top:1px solid #333;margin:34px 10px 4px"><br></div>')).toContain('border-top:1px solid #333;font-size:2px');
  });

  it('pins top-aligned cells with valign for Word', () => {
    expect(wordify('<td style="text-align:center;vertical-align:top">x</td>')).toBe('<td valign="top" style="text-align:center;vertical-align:top">x</td>');
  });

  it('letterhead is a table with the company, NOA and reference', () => {
    const lh = wordLetterhead({ logo: '', company: 'Sample Properties Inc.', noaNumber: 'NOA-2026-001', reference: 'RFA-2026-0005' });
    expect(lh).toMatch(/^<table/);
    expect(lh).toContain('Sample Properties Inc.');
    expect(lh).toContain('NOA-2026-001');
    expect(lh).toContain('Reference: RFA-2026-0005');
    expect(lh).not.toContain('<img');
  });

  it('file name is safe and names the RFA, NOA and revision', () => {
    expect(docxFileName('RFA-2026-0005', 'NOA/2026:01', 2)).toBe('RFA-2026-0005 NOA-2026-01 v2 - Procurement Package.docx');
    expect(docxFileName(null, '', null)).toBe('RFA - Procurement Package.docx');
    expect(docxFileName('RFA-2026-0005', ' NOA-1 ', 'DRAFT')).toBe('RFA-2026-0005 NOA-1 DRAFT - Procurement Package.docx');
  });
});

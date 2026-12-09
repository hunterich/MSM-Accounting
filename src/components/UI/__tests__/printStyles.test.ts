import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// PrintPreviewModal prints through react-to-print, which copies the app's
// styles into a frame where the document is a direct child of <body>. A global
// print rule that hides body children printed every report and invoice as one
// blank page.
describe('global print styles', () => {
  const css = readFileSync(resolve(__dirname, '../../../index.css'), 'utf8');
  const printBlocks = [...css.matchAll(/@media\s+print\s*{([\s\S]*?)\n}/g)].map((m) => m[1]);

  it('never hide the direct children of body when printing', () => {
    for (const block of printBlocks) {
      expect(block).not.toMatch(/body\s*>\s*\*[^{]*{[^}]*display\s*:\s*none/);
    }
  });

  it('leave the page size to the print preview', () => {
    for (const block of printBlocks) expect(block).not.toMatch(/@page/);
  });
});

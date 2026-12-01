import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeAudit } from './npm-audit-summary.mjs';

const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
const report = (override, vulnerabilities = {}) => ({ metadata: { vulnerabilities: { ...counts, ...override } }, vulnerabilities });

test('reports moderate entries, advisory links and dependency paths without blocking', () => {
  const summary = summarizeAudit(report({ moderate: 2 }, {
    next: { severity: 'moderate', via: [
      { url: 'https://github.com/advisories/GHSA-7qx7-33qx-rqx2' },
      { url: 'https://github.com/advisories/GHSA-7qx7-33qx-rqx2' },
      { url: 'javascript:unsafe' },
    ] },
    '@test/dependent': { severity: 'moderate', via: ['next'] },
  }));
  assert.equal(summary.moderate, 2);
  assert.equal(summary.blocking, false);
  assert.match(summary.markdown, /\| 0 \| 0 \| 2 \| 0 \| 0 \|/);
  assert.match(summary.markdown, /via `next`/);
  assert.equal(summary.markdown.match(/https:\/\/github.com\/advisories\/GHSA-7qx7-33qx-rqx2/g)?.length, 1);
  assert.doesNotMatch(summary.markdown, /javascript:/);
});

test('clean audit is nonblocking while high and critical remain blocking', () => {
  assert.equal(summarizeAudit(report({})).blocking, false);
  assert.equal(summarizeAudit(report({ high: 1 })).blocking, true);
  assert.equal(summarizeAudit(report({ critical: 1 })).blocking, true);
});

test('invalid or unavailable audit data is not reported as clean', () => {
  for (const bad of [{}, report({ moderate: -1 }), { ...report({}), error: { code: 'E500' } }]) {
    assert.throws(() => summarizeAudit(bad), /Invalid or unavailable/);
  }
});

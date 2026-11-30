import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const severities = ['info', 'low', 'moderate', 'high', 'critical'];
const advisoryUrl = /^https:\/\/github\.com\/advisories\/(GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})$/;
const packageName = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i;

export function summarizeAudit(report) {
  const counts = report?.metadata?.vulnerabilities;
  const packages = report?.vulnerabilities;
  if (report?.error || !counts || !packages || Array.isArray(packages) || typeof packages !== 'object' ||
      severities.some((severity) => !Number.isSafeInteger(counts[severity]) || counts[severity] < 0)) {
    throw new Error('Invalid or unavailable npm audit report (registry or npm error).');
  }

  const lines = [
    '## npm dependency audit',
    '',
    '| Info | Low | Moderate | High | Critical |',
    '| ---: | ---: | ---: | ---: | ---: |',
    `| ${severities.map((severity) => counts[severity]).join(' | ')} |`,
    '',
    'Counts are affected package entries as reported by npm, not distinct advisories. Moderate findings are visible warnings, not failures. High and critical findings fail this audit check.',
  ];
  const rows = [];
  for (const [name, entry] of Object.entries(packages).sort(([a], [b]) => a.localeCompare(b))) {
    if (!packageName.test(name) || !['moderate', 'high', 'critical'].includes(entry?.severity)) continue;
    const references = new Set();
    for (const item of Array.isArray(entry.via) ? entry.via : []) {
      if (typeof item === 'string') {
        if (packageName.test(item)) references.add(`via \`${item}\``);
      } else {
        const advisory = advisoryUrl.exec(item?.url ?? '');
        if (advisory) references.add(`[${advisory[1]}](${advisory[0]})`);
      }
    }
    rows.push(`| \`${name}\` | ${entry.severity} | ${[...references].join(', ') || 'See npm audit report'} |`);
  }
  if (rows.length) {
    lines.push('', '| Package | Severity | Advisory or dependency path |', '| --- | --- | --- |', ...rows);
  }
  return {
    markdown: lines.join('\n') + '\n',
    moderate: counts.moderate,
    blocking: counts.high > 0 || counts.critical > 0,
  };
}

export function runSummary(reportPath) {
  try {
    const result = summarizeAudit(JSON.parse(readFileSync(reportPath, 'utf8')));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.markdown);
    process.stdout.write(result.markdown);
    if (result.moderate > 0) {
      console.log(`::warning title=Moderate npm audit findings::npm reports ${result.moderate} moderate package entries. Review the dependency audit job summary.`);
    }
    return result.blocking ? 1 : 0;
  } catch {
    console.error('::error title=npm audit unavailable::No valid npm audit report was produced.');
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = runSummary(process.argv[2]);
}

import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
// @ts-expect-error react-dom/server is available at runtime; this project does not ship @types/react-dom.
import { renderToStaticMarkup } from 'react-dom/server';

const mocks = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock('../../../hooks/useBackup', () => ({
  useBackupSettings: () => ({ data: { pgToolsOk: true, enabled: true, frequency: 'DAILY', times: ['00:00'], retentionDailyCount: 7, retentionMonthlyCount: 12, folderDestinations: [] } }),
  useUpdateBackupSettings: () => ({}), useBackupHistory: () => ({ data: { data: [] } }),
  useBackupStatus: mocks.status, useRunBackup: () => ({}), useRestoreBackup: () => ({}), downloadBackupFile: vi.fn(),
}));
import BackupPanel from '../BackupPanel';

afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });

it('warns when no successful backup is recorded', () => {
  mocks.status.mockReturnValue({ data: { lastSuccess: null, latest: null } });
  expect(renderToStaticMarkup(<BackupPanel />)).toContain('No successful backup is recorded');
});

it('warns about stale backups and failed destinations independently', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
  mocks.status.mockReturnValue({ data: { lastSuccess: '2026-11-29T00:00:00Z', latest: { status: 'PARTIAL' } } });
  const html = renderToStaticMarkup(<BackupPanel />);
  expect(html).toContain('more than 24 hours ago');
  expect(html).toContain('some destination failures');
});

it('reports a recent success and warns when status cannot be checked', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
  mocks.status.mockReturnValueOnce({ data: { lastSuccess: '2026-11-30T12:00:00Z', latest: { status: 'SUCCESS' } } });
  const html = renderToStaticMarkup(<BackupPanel />);
  expect(html).toContain('Last successful backup:');
  expect(html).not.toContain('more than 24 hours ago');
  mocks.status.mockReturnValueOnce({ isError: true });
  expect(renderToStaticMarkup(<BackupPanel />)).toContain('Could not check backup status');
});

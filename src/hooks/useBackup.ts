import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/apiClient';
import { resolveApiBase } from '../lib/apiBase';

export type FolderDestination = { label: string; path: string; enabled: boolean };
export type OffsiteTarget = 'S3' | 'LINUX_M8';
export type BackupSettings = {
  offsiteTarget: OffsiteTarget | null;
  effectiveOffsiteTarget: OffsiteTarget | null;
  offsiteTargets: { id: OffsiteTarget; label: string }[];
  enabled: boolean;
  frequency: 'DAILY' | 'TWICE_DAILY' | 'WEEKLY';
  times: string[];
  retentionDailyCount: number;
  retentionMonthlyCount: number;
  canonicalDir: string | null;
  folderDestinations: FolderDestination[];
  downloadEnabled: boolean;
  pgToolsPathOverride: string | null;
  pgToolsOk: boolean;
  pgToolsMessage: string;
  freshness: { lastSuccess: string | null; stale: boolean };
  protectedBackups: boolean;
  protectionConfigured: boolean;
  monitoringConfigured: boolean;
  timeZone: string | null;
  folderChecks?: { label: string; path: string; enabled: boolean; writable: boolean; message: string }[];
};
export type BackupRecord = {
  id: string;
  createdAt: string;
  type: 'AUTO' | 'MANUAL' | 'PRE_RESTORE_SAFETY';
  fileName: string;
  sizeBytes: number;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  destinations: { label: string; path: string; status: string; error?: string }[];
  error?: string | null;
};

export const BACKUP_KEYS = {
  settings: ['backup', 'settings'] as const,
  history: (page: number) => ['backup', 'history', page] as const,
};

export function useBackupSettings() {
  return useQuery({
    queryKey: BACKUP_KEYS.settings,
    queryFn: () => api.get<BackupSettings>('/api/v1/backup/settings'),
    refetchInterval: 60_000,
  });
}

export function useUpdateBackupSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<BackupSettings>) => api.put<BackupSettings>('/api/v1/backup/settings', body),
    onSuccess: (data) => qc.setQueryData(BACKUP_KEYS.settings, data),
  });
}

export function useTestBackupDestination() {
  return useMutation({
    mutationFn: (target: OffsiteTarget) => api.post('/api/v1/backup/destination-test', { target }),
  });
}

export function useBackupHistory(page = 1) {
  return useQuery({
    queryKey: BACKUP_KEYS.history(page),
    queryFn: () => api.get<{ data: BackupRecord[]; total: number }>('/api/v1/backup/history', { page }),
  });
}

export function useRunBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ status: 'SUCCESS' | 'PARTIAL' | 'FAILED' }>('/api/v1/backup/run', {}),
    onSettled: () => qc.invalidateQueries({ queryKey: ['backup'] }),
  });
}

export function useRestoreBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/v1/backup/${id}/restore`, { confirm: 'RESTORE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['backup'] }),
  });
}

/**
 * Stream a backup file to the browser. Mirrors apiClient: tenant context is
 * derived server-side from the session cookie, so we only send credentials
 * (no x-org-id header).
 */
export async function downloadBackupFile(id: string, fileName: string): Promise<void> {
  const base = resolveApiBase();
  const res = await fetch(`${base}/api/v1/backup/${id}/download`, {
    credentials: 'include',
  });
  if (!res.ok) throw new Error('Download failed');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

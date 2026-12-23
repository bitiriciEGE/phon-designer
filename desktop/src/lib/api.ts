import type {
  AnalysisReport,
  AppInfo,
  BackupRecord,
  CaptureWindowSource,
  DeviceInfo,
  HomeScreenLayout,
  LayoutDiff,
  McpConfigData,
  RemoteControlStatus,
  ScreenTimeImportEntry,
  ScreenTimeReport,
  TransportMode,
  VideoMirrorStatus,
} from './types';

declare global {
  interface Window {
    phonDesktop?: {
      isElectron: boolean;
      getConfig: () => Promise<{
        apiBaseUrl: string;
        wsUrl: string;
        apiToken: string;
        isPackaged: boolean;
      }>;
      openExternal: (url: string) => Promise<boolean>;
      listWindows?: () => Promise<CaptureWindowSource[]>;
    };
  }
}

let apiBase = window.phonDesktop?.isElectron ? 'http://127.0.0.1:8765' : '';
let wsBase = window.phonDesktop?.isElectron
  ? 'ws://127.0.0.1:8765/ws'
  : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;
let apiToken = '';

export async function initApiClient(): Promise<{ apiToken: string; wsUrl: string }> {
  if (window.phonDesktop?.isElectron) {
    const cfg = await window.phonDesktop.getConfig();
    apiBase = cfg.apiBaseUrl;
    wsBase = cfg.wsUrl;
    apiToken = cfg.apiToken || '';
  }
  return { apiToken, wsUrl: getWsUrl() };
}

export function getWsUrl(): string {
  if (!apiToken) return wsBase;
  const sep = wsBase.includes('?') ? '&' : '?';
  return `${wsBase}${sep}token=${encodeURIComponent(apiToken)}`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };
  if (apiToken) {
    headers['X-Phon-Token'] = apiToken;
  }
  const res = await fetch(`${apiBase}${path}`, {
    ...init,
    headers,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export function iconUrl(udid: string, bundleId: string, transport: TransportMode = 'auto'): string {
  const tok = apiToken ? `&token=${encodeURIComponent(apiToken)}` : '';
  return `${apiBase}/api/devices/${encodeURIComponent(udid)}/icon/${encodeURIComponent(bundleId)}?transport=${transport}${tok}`;
}

export function wallpaperUrl(udid: string, transport: TransportMode = 'auto'): string {
  const tok = apiToken ? `&token=${encodeURIComponent(apiToken)}` : '';
  return `${apiBase}/api/devices/${encodeURIComponent(udid)}/wallpaper?transport=${transport}${tok}`;
}

export const api = {
  health: () => requestJson<{ status: string }>('/api/health'),
  listDevices: (includeDemo = true) =>
    requestJson<{ devices: DeviceInfo[] }>(`/api/devices?include_demo=${includeDemo}`),
  enableWifi: (udid: string, enable = true) =>
    requestJson<{ udid: string; wifi_enabled: boolean; message: string }>(
      `/api/devices/${encodeURIComponent(udid)}/enable-wifi`,
      { method: 'POST', body: JSON.stringify({ enable }) }
    ),
  getLayout: (udid: string, transport: TransportMode = 'auto', includeSystem = false) =>
    requestJson<{ layout: HomeScreenLayout; apps: AppInfo[]; analysis: AnalysisReport }>(
      `/api/devices/${encodeURIComponent(udid)}/layout?transport=${transport}&include_system_apps=${includeSystem}`
    ),
  previewOrganize: (
    udid: string,
    folders: { name: string; bundle_ids: string[]; page_index?: number | null }[],
    transport: TransportMode = 'auto'
  ) =>
    requestJson<{ layout: HomeScreenLayout; diff: LayoutDiff }>(
      `/api/devices/${encodeURIComponent(udid)}/layout/preview`,
      {
        method: 'POST',
        body: JSON.stringify({ folders, keep_unlisted_on_homescreen: true, keep_widgets: true, transport }),
      }
    ),
  applyLayout: (
    udid: string,
    layout: HomeScreenLayout,
    reason: string,
    transport: TransportMode = 'auto'
  ) =>
    requestJson<{ backup: BackupRecord; diff: LayoutDiff; layout: HomeScreenLayout }>(
      `/api/devices/${encodeURIComponent(udid)}/layout/apply`,
      {
        method: 'POST',
        body: JSON.stringify({ layout, reason, source: 'manual', transport }),
      }
    ),
  listBackups: (udid?: string) =>
    requestJson<{ backups: BackupRecord[] }>(
      udid ? `/api/backups?udid=${encodeURIComponent(udid)}` : '/api/backups'
    ),
  createBackup: (udid: string, transport: TransportMode = 'auto') =>
    requestJson<{ backup: BackupRecord }>(
      `/api/devices/${encodeURIComponent(udid)}/backups/create?transport=${transport}`,
      { method: 'POST' }
    ),
  restoreBackup: (udid: string, backupId: string, transport: TransportMode = 'auto') =>
    requestJson<{ restored_from: BackupRecord; safety_backup: BackupRecord; diff: LayoutDiff }>(
      `/api/devices/${encodeURIComponent(udid)}/backups/restore`,
      { method: 'POST', body: JSON.stringify({ backup_id: backupId, transport }) }
    ),
  videoStatus: () => requestJson<VideoMirrorStatus>('/api/video-mirror/status'),
  videoStart: (serverName = 'Phon Designer') =>
    requestJson<VideoMirrorStatus>('/api/video-mirror/start', {
      method: 'POST',
      body: JSON.stringify({ server_name: serverName }),
    }),
  videoStop: () =>
    requestJson<VideoMirrorStatus>('/api/video-mirror/stop', { method: 'POST' }),
  remoteStatus: () => requestJson<RemoteControlStatus>('/api/remote-control/status'),
  remoteStart: () =>
    requestJson<RemoteControlStatus>('/api/remote-control/start', { method: 'POST' }),
  remoteStop: () =>
    requestJson<RemoteControlStatus>('/api/remote-control/stop', { method: 'POST' }),
  remoteAction: (action: string) =>
    requestJson<{ ok: boolean; action: string }>('/api/remote-control/action', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  remoteType: (text: string) =>
    requestJson<{ ok: boolean; typed: number }>('/api/remote-control/type', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  mcpConfig: () => requestJson<McpConfigData>('/api/mcp-config'),
  getScreenTime: (udid: string, days = 7, transport: TransportMode = 'auto') =>
    requestJson<ScreenTimeReport>(
      `/api/devices/${encodeURIComponent(udid)}/screen-time?days=${days}&transport=${transport}`
    ),
  importScreenTime: (
    udid: string,
    entries: ScreenTimeImportEntry[],
    transport: TransportMode = 'auto'
  ) =>
    requestJson<{ saved_count: number; report: ScreenTimeReport }>(
      `/api/devices/${encodeURIComponent(udid)}/screen-time/import`,
      {
        method: 'POST',
        body: JSON.stringify({ entries, source: 'manual', transport }),
      }
    ),
  ocrScreenTime: (
    udid: string,
    imageBase64: string,
    date?: string,
    transport: TransportMode = 'auto'
  ) =>
    requestJson<{
      raw_lines: string[];
      parsed_entries: ScreenTimeImportEntry[];
      saved_count: number;
      report: ScreenTimeReport;
    }>(`/api/devices/${encodeURIComponent(udid)}/screen-time/ocr`, {
      method: 'POST',
      body: JSON.stringify({ image_base64: imageBase64, date, transport }),
    }),
  clearScreenTime: (udid: string) =>
    requestJson<{ ok: boolean }>(
      `/api/devices/${encodeURIComponent(udid)}/screen-time/clear`,
      { method: 'POST' }
    ),
};

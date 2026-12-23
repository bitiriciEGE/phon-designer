import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Loader2,
  MonitorPlay,
  Plug,
  RefreshCw,
  Save,
  Smartphone,
  Undo2,
  Usb,
  Wifi,
  AlertTriangle,
} from 'lucide-react';
import { api, getWsUrl, initApiClient } from './lib/api';
import type {
  AnalysisReport,
  AppInfo,
  BackupRecord,
  DeviceInfo,
  HomeScreenLayout,
  TransportMode,
} from './lib/types';
import { PhoneMirror } from './components/PhoneMirror';
import { AppCatalog } from './components/AppCatalog';
import { VideoMirrorTab } from './components/VideoMirrorTab';
import { BackupPanel } from './components/BackupPanel';
import { McpPanel } from './components/McpPanel';

type Tab = 'mirror' | 'video' | 'backups' | 'mcp';

export default function App() {
  const [tab, setTab] = useState<Tab>('mirror');
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [selectedUdid, setSelectedUdid] = useState<string>('');
  const [transport, setTransport] = useState<TransportMode>('auto');
  const [layout, setLayout] = useState<HomeScreenLayout | null>(null);
  const [savedLayout, setSavedLayout] = useState<HomeScreenLayout | null>(null);
  const [apps, setApps] = useState<AppInfo[]>([]);
  const [analysis, setAnalysis] = useState<AnalysisReport | null>(null);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [clientReady, setClientReady] = useState(false);

  const selectedUdidRef = useRef(selectedUdid);
  selectedUdidRef.current = selectedUdid;

  const showToast = useCallback((kind: 'ok' | 'err' | 'info', text: string) => {
    setToast({ kind, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const res = await api.listDevices(true);
      setDevices(res.devices);
      if (!selectedUdidRef.current && res.devices.length > 0) {
        // Prefer real device over Demo
        const firstReal = res.devices.find((d) => !d.is_mock);
        setSelectedUdid((firstReal || res.devices[0]).udid);
      }
    } catch (err: any) {
      showToast('err', `Cihazlar alınamadı: ${err.message}`);
    }
  }, [showToast]);

  const loadDeviceState = useCallback(
    async (udid: string, mode: TransportMode) => {
      if (!udid) return;
      setLoading(true);
      try {
        const [layoutRes, backupRes] = await Promise.all([
          api.getLayout(udid, mode, false),
          api.listBackups(udid),
        ]);
        setLayout(layoutRes.layout);
        setSavedLayout(structuredClone(layoutRes.layout));
        setApps(layoutRes.apps);
        setAnalysis(layoutRes.analysis);
        setBackups(backupRes.backups);
        setDirty(false);
        setActivePageIndex((prev) =>
          Math.min(prev, Math.max(0, layoutRes.layout.pages.length - 1))
        );
      } catch (err: any) {
        showToast('err', err.message);
      } finally {
        setLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    initApiClient()
      .catch(() => {})
      .finally(() => setClientReady(true));
  }, []);

  useEffect(() => {
    if (!clientReady) return;
    loadDevices();
  }, [clientReady, loadDevices]);

  useEffect(() => {
    if (clientReady && selectedUdid) {
      loadDeviceState(selectedUdid, transport);
    }
  }, [clientReady, selectedUdid, transport, loadDeviceState]);

  // Live WebSocket updates (when MCP agent modifies the layout)
  useEffect(() => {
    if (!clientReady) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(getWsUrl());
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          retryTimer = setTimeout(connect, 2500);
        }
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.event === 'layout_updated' && msg.udid === selectedUdidRef.current) {
            if (msg.source === 'mcp' || msg.message) {
              showToast('info', msg.message || `Ana ekran güncellendi: ${msg.summary || ''}`);
            }
            loadDeviceState(selectedUdidRef.current, transport);
          } else if (msg.event === 'backup_created' && msg.udid === selectedUdidRef.current) {
            api.listBackups(selectedUdidRef.current).then((r) => setBackups(r.backups)).catch(() => {});
          }
        } catch {
          // ignore
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
    };
  }, [clientReady, loadDeviceState, showToast, transport]);

  const activeDevice = devices.find((d) => d.udid === selectedUdid) || null;

  const handleUpdateLayout = (next: HomeScreenLayout) => {
    setLayout(next);
    setDirty(true);
  };

  const handleDiscard = () => {
    if (savedLayout) {
      setLayout(structuredClone(savedLayout));
      setDirty(false);
    }
  };

  const handleApply = async () => {
    if (!layout || !selectedUdid) return;
    setBusy(true);
    try {
      const res = await api.applyLayout(
        selectedUdid,
        layout,
        'Masaüstü arayüzünden ana ekran düzeni',
        transport
      );
      setLayout(res.layout);
      setSavedLayout(structuredClone(res.layout));
      setDirty(false);
      showToast('ok', `Uygulandı (${res.diff.summary}). Otomatik yedek: ${res.backup.id.slice(0, 15)}`);
      loadDeviceState(selectedUdid, transport);
    } catch (err: any) {
      showToast('err', `Uygulama hatası: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleEnableWifi = async () => {
    if (!activeDevice) return;
    setBusy(true);
    try {
      const res = await api.enableWifi(activeDevice.udid, true);
      showToast('ok', res.message);
      await loadDevices();
    } catch (err: any) {
      showToast('err', `Wi-Fi etkinleştirilemedi: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAddAppToPage = (app: AppInfo) => {
    if (!layout) return;
    const next: HomeScreenLayout = structuredClone(layout);
    const existsId = `app:${app.bundle_id}`;
    // Prevent duplicate
    next.dock = next.dock.filter((x) => x.id !== existsId);
    for (const pg of next.pages) {
      pg.items = pg.items.filter((x) => x.id !== existsId);
      for (const it of pg.items) {
        if (it.type === 'folder') {
          it.folder_pages = it.folder_pages.map((fp) => fp.filter((c) => c.id !== existsId));
        }
      }
    }
    const page = next.pages[Math.min(activePageIndex, next.pages.length - 1)];
    page.items.push({
      id: existsId,
      type: 'app',
      bundle_id: app.bundle_id,
      display_name: app.display_name,
      category: app.category,
      folder_pages: [],
    });
    handleUpdateLayout(next);
  };

  const handleAddAppToOpenFolder = (app: AppInfo) => {
    if (!layout || !openFolderId) return;
    const next: HomeScreenLayout = structuredClone(layout);
    const existsId = `app:${app.bundle_id}`;
    next.dock = next.dock.filter((x) => x.id !== existsId);
    for (const pg of next.pages) {
      pg.items = pg.items.filter((x) => x.id !== existsId);
      for (const it of pg.items) {
        if (it.type === 'folder') {
          it.folder_pages = it.folder_pages.map((fp) => fp.filter((c) => c.id !== existsId));
        }
      }
    }
    for (const pg of next.pages) {
      const folder = pg.items.find((x) => x.id === openFolderId && x.type === 'folder');
      if (folder) {
        if (!folder.folder_pages.length) folder.folder_pages = [[]];
        folder.folder_pages[0].push({
          id: existsId,
          type: 'app',
          bundle_id: app.bundle_id,
          display_name: app.display_name,
          category: app.category,
          folder_pages: [],
        });
        break;
      }
    }
    handleUpdateLayout(next);
  };

  const handleAutoOrganizePreview = async () => {
    if (!selectedUdid || !analysis?.suggested_folders.length) return;
    setBusy(true);
    try {
      const res = await api.previewOrganize(
        selectedUdid,
        analysis.suggested_folders.map((sf) => ({
          name: sf.name,
          bundle_ids: sf.bundle_ids,
        })),
        transport
      );
      setLayout(res.layout);
      setDirty(true);
      setActivePageIndex(0);
      showToast('info', `Önizleme hazır: ${res.diff.summary}. Memnunsanız "iPhone'a Uygula"ya basın.`);
    } catch (err: any) {
      showToast('err', err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    if (!selectedUdid) return;
    setBusy(true);
    try {
      const res = await api.createBackup(selectedUdid, transport);
      showToast('ok', `Yedek alındı: ${res.backup.id}`);
      const b = await api.listBackups(selectedUdid);
      setBackups(b.backups);
    } catch (err: any) {
      showToast('err', err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreBackup = async (backupId: string) => {
    if (!selectedUdid) return;
    setBusy(true);
    try {
      const res = await api.restoreBackup(selectedUdid, backupId, transport);
      showToast('ok', `Geri yüklendi (${res.diff.summary}). Güvenlik yedeği alındı.`);
      await loadDeviceState(selectedUdid, transport);
    } catch (err: any) {
      showToast('err', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#09090d] text-zinc-100">
      {/* Top Bar */}
      <header className="h-15 shrink-0 border-b border-zinc-800/80 bg-zinc-950/90 px-4 flex items-center justify-between gap-3">
        {/* Brand */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-sky-500/20">
            <Smartphone className="w-4 h-4 text-white" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight leading-none">Phon Designer</div>
            <div className="text-[10px] text-zinc-400 flex items-center gap-1 mt-0.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${wsConnected ? 'bg-emerald-400' : 'bg-amber-400'}`}
              />
              {wsConnected ? 'Canlı MCP Senkron' : 'Bağlanıyor...'}
            </div>
          </div>
        </div>

        {/* Device & Transport Controls */}
        <div className="flex items-center gap-2 min-w-0">
          <select
            value={selectedUdid}
            onChange={(e) => setSelectedUdid(e.target.value)}
            className="bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500 max-w-[230px]"
          >
            {devices.map((d) => (
              <option key={d.udid} value={d.udid}>
                {d.name} ({d.transports.join(' + ')}) · iOS {d.ios_version}
              </option>
            ))}
          </select>

          {activeDevice && !activeDevice.is_mock && (
            <>
              <div className="flex items-center rounded-xl bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                {(
                  [
                    ['auto', 'Oto'],
                    ['usb', 'USB'],
                    ['wifi', 'Wi-Fi'],
                  ] as [TransportMode, string][]
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTransport(m)}
                    className={`px-2 py-1 rounded-lg transition flex items-center gap-1 ${
                      transport === m ? 'bg-zinc-100 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {m === 'usb' && <Usb className="w-3 h-3" />}
                    {m === 'wifi' && <Wifi className="w-3 h-3" />}
                    {label}
                  </button>
                ))}
              </div>

              {activeDevice.transports.includes('USB') && !activeDevice.wifi_enabled && (
                <button
                  type="button"
                  onClick={handleEnableWifi}
                  disabled={busy}
                  className="px-2.5 py-1.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-300 hover:bg-sky-500/25 text-[11px] font-medium flex items-center gap-1.5 transition"
                >
                  <Wifi className="w-3.5 h-3.5" />
                  Wi-Fi Aç
                </button>
              )}

              {activeDevice.wifi_enabled && (
                <span
                  title="Kablosuz Wi-Fi bağlantısı aktif"
                  className="px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[10.5px] flex items-center gap-1"
                >
                  <Wifi className="w-3 h-3" />
                  Wi-Fi Hazır
                </span>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => {
              loadDevices();
              if (selectedUdid) loadDeviceState(selectedUdid, transport);
            }}
            className="p-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 transition"
            title="Yenile"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-xl p-1 text-xs shrink-0">
          {(
            [
              ['mirror', 'Ana Ekran', Smartphone],
              ['video', 'Canlı Video', MonitorPlay],
              ['backups', 'Yedekler', Archive],
              ['mcp', 'MCP', Plug],
            ] as [Tab, string, React.ComponentType<{ className?: string }>][]
          ).map(([t, label, Icon]) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition ${
                tab === t ? 'bg-zinc-100 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Dirty / Apply Bar */}
      {dirty && tab === 'mirror' && (
        <div className="bg-amber-500/12 border-b border-amber-500/30 px-4 py-2 flex items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2 text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Kaydedilmemiş ana ekran değişiklikleri var. Uyguladığınızda önce otomatik yedek alınacaktır.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDiscard}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Vazgeç
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={busy}
              className="px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold flex items-center gap-1.5 shadow-lg shadow-emerald-500/20"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              iPhone'a Uygula (Yedekli)
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-hidden">
        {tab === 'mirror' && (
          <div className="h-full grid grid-cols-1 lg:grid-cols-[440px_1fr] gap-4 p-4 overflow-y-auto lg:overflow-hidden">
            <div className="flex items-center justify-center min-h-0">
              {loading && !layout ? (
                <div className="flex flex-col items-center gap-3 text-zinc-400 text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                  iPhone ana ekranı okunuyor...
                </div>
              ) : layout ? (
                <PhoneMirror
                  udid={selectedUdid}
                  transport={transport}
                  layout={layout}
                  activePageIndex={activePageIndex}
                  onChangePage={setActivePageIndex}
                  onUpdateLayout={handleUpdateLayout}
                  onOpenFolderChange={setOpenFolderId}
                />
              ) : (
                <div className="text-xs text-zinc-500">Cihaz seçin.</div>
              )}
            </div>

            <div className="min-h-0 h-full">
              <AppCatalog
                udid={selectedUdid}
                transport={transport}
                apps={apps}
                analysis={analysis}
                activeFolderOpen={Boolean(openFolderId)}
                onAddAppToPage={handleAddAppToPage}
                onAddAppToOpenFolder={handleAddAppToOpenFolder}
                onAutoOrganizePreview={handleAutoOrganizePreview}
                busy={busy}
              />
            </div>
          </div>
        )}

        {tab === 'video' && (
          <div className="h-full overflow-y-auto">
            <VideoMirrorTab />
          </div>
        )}

        {tab === 'backups' && (
          <div className="h-full overflow-y-auto">
            <BackupPanel
              backups={backups}
              udid={selectedUdid}
              onCreateBackup={handleCreateBackup}
              onRestoreBackup={handleRestoreBackup}
              busy={busy}
            />
          </div>
        )}

        {tab === 'mcp' && (
          <div className="h-full overflow-y-auto">
            <McpPanel />
          </div>
        )}
      </main>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-md rounded-xl border px-4 py-3 shadow-2xl text-xs flex items-center gap-2.5 backdrop-blur-xl ${
            toast.kind === 'ok'
              ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-100'
              : toast.kind === 'err'
                ? 'bg-rose-950/90 border-rose-500/40 text-rose-100'
                : 'bg-sky-950/90 border-sky-500/40 text-sky-100'
          }`}
        >
          {toast.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}

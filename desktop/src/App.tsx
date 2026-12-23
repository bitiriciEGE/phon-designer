import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Loader2,
  MonitorPlay,
  Plug,
  RefreshCw,
  Save,
  Smartphone,
  Sparkles,
  Undo2,
  Usb,
  Wifi,
} from 'lucide-react';
import { api, getWsUrl, initApiClient, wallpaperUrl } from './lib/api';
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
import { ScreenTimePanel } from './components/ScreenTimePanel';

type Tab = 'mirror' | 'screentime' | 'video' | 'backups' | 'mcp';

// Critically damped default UI spring (Apple Design SKILL.md §4: bounce: 0, duration: 0.34)
const CRITICALLY_DAMPED = { type: 'spring' as const, bounce: 0, duration: 0.34 };

export default function App() {
  const prefersReduced = useReducedMotion();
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
  const [ambientWallpaper, setAmbientWallpaper] = useState(true);
  const [ambientWpFailed, setAmbientWpFailed] = useState(false);
  const [screenTimeRefresh, setScreenTimeRefresh] = useState(0);

  const selectedUdidRef = useRef(selectedUdid);
  selectedUdidRef.current = selectedUdid;
  const wsRef = useRef<WebSocket | null>(null);

  const sendWs = useCallback((payload: Record<string, any>) => {
    const sock = wsRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(JSON.stringify(payload));
    }
  }, []);

  const showToast = useCallback((kind: 'ok' | 'err' | 'info', text: string) => {
    setToast({ kind, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4200);
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const res = await api.listDevices(true);
      setDevices(res.devices);
      if (!selectedUdidRef.current && res.devices.length > 0) {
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
      setAmbientWpFailed(false);
      loadDeviceState(selectedUdid, transport);
    }
  }, [clientReady, selectedUdid, transport, loadDeviceState]);

  useEffect(() => {
    if (!clientReady) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(getWsUrl());
      wsRef.current = ws;
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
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
          } else if (msg.event === 'screen_time_updated' && msg.udid === selectedUdidRef.current) {
            setScreenTimeRefresh((n) => n + 1);
            if (msg.message) showToast('info', msg.message);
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

  const ambientWpSrc = useMemo(() => {
    if (!clientReady || !selectedUdid) return '';
    return wallpaperUrl(selectedUdid, transport);
  }, [clientReady, selectedUdid, transport]);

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
      showToast('ok', `Uygulandı (${res.diff.summary})`);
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
      showToast('info', `Önizleme hazır: ${res.diff.summary}`);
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
      showToast('ok', `Yedek kaydedildi (${res.backup.id.slice(0, 15)})`);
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
      showToast('ok', `Geri yüklendi (${res.diff.summary})`);
      await loadDeviceState(selectedUdid, transport);
    } catch (err: any) {
      showToast('err', err.message);
    } finally {
      setBusy(false);
    }
  };

  const navItems: [Tab, string, React.ComponentType<{ className?: string }>][] = [
    ['mirror', 'Ana Ekran', Smartphone],
    ['screentime', 'Ekran Süresi', Clock],
    ['video', 'Canlı Kontrol', MonitorPlay],
    ['backups', 'Yedekler', Archive],
    ['mcp', 'MCP', Plug],
  ];

  const transportOptions: [TransportMode, string][] = [
    ['auto', 'Oto'],
    ['usb', 'USB'],
    ['wifi', 'Wi-Fi'],
  ];

  const springTransition = prefersReduced ? { duration: 0.14 } : CRITICALLY_DAMPED;

  return (
    <div className="relative h-screen w-screen overflow-hidden flex flex-col apple-canvas">
      {/* Restrained, subtle wallpaper tint (§12 Restraint: keep focus on the content, not busy aurora) */}
      {ambientWallpaper && ambientWpSrc && !ambientWpFailed && (
        <img
          src={ambientWpSrc}
          alt=""
          aria-hidden="true"
          onError={() => setAmbientWpFailed(true)}
          className="pointer-events-none select-none fixed inset-0 w-full h-full object-cover scale-125 blur-[120px] opacity-[0.15] saturate-125 transition-opacity duration-500"
        />
      )}

      {/* Unified Floating Translucent Toolbar (§12 Translucent chrome, §16 Clear Wayfinding) */}
      <header className="relative z-30 shrink-0 px-5 pt-3.5 pb-2">
        <div className="apple-toolbar rounded-2xl px-3.5 py-2 flex items-center justify-between gap-3 flex-wrap xl:flex-nowrap">
          {/* Brand & Live Status */}
          <div className="flex items-center gap-2.5 pl-0.5 shrink-0">
            <div className="w-8 h-8 rounded-[10px] bg-[#0a84ff] flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.32),0_3px_10px_rgba(10,132,255,0.35)]">
              <Smartphone className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="text-[13.5px] type-title text-white leading-none">Phon Designer</div>
              <div className="type-caption text-[10.5px] text-white/55 flex items-center gap-1.5 mt-0.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    wsConnected ? 'bg-[#30d158]' : 'bg-[#ff9f0a]'
                  }`}
                />
                {wsConnected ? 'MCP Senkron' : 'Bağlanıyor'}
              </div>
            </div>
          </div>

          {/* Center: Sliding Spring Navigation (§3 Interruptible shared-layout spring) */}
          <nav
            aria-label="Ana bölümler"
            className="apple-segmented rounded-xl p-1 flex items-center gap-0.5 text-xs shrink-0"
          >
            {navItems.map(([key, label, Icon]) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`relative px-3.5 py-1.5 rounded-[9px] font-medium flex items-center gap-1.5 transition-colors select-none ${
                    active ? 'text-white' : 'text-white/60 hover:text-white/90'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="main-nav-thumb"
                      transition={springTransition}
                      className="absolute inset-0 rounded-[9px] apple-segmented-thumb"
                    />
                  )}
                  <Icon className="relative z-10 w-3.5 h-3.5" />
                  <span className="relative z-10">{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Device & Transport Controls grouped directly together (§16 Grouping & Mapping) */}
          <div className="flex items-center gap-2 min-w-0">
            <select
              value={selectedUdid}
              onChange={(e) => setSelectedUdid(e.target.value)}
              aria-label="Bağlı iPhone seçimi"
              className="apple-input rounded-xl px-3 py-1.5 text-xs max-w-[225px] cursor-pointer"
            >
              {devices.map((d) => (
                <option key={d.udid} value={d.udid}>
                  {d.name} ({d.transports.join(' + ')}) · iOS {d.ios_version}
                </option>
              ))}
            </select>

            {activeDevice && !activeDevice.is_mock && (
              <>
                <div className="apple-segmented rounded-xl p-0.5 flex items-center text-[11px]">
                  {transportOptions.map(([m, label]) => {
                    const active = transport === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setTransport(m)}
                        className={`relative px-2.5 py-1 rounded-[9px] font-medium flex items-center gap-1 transition-colors select-none ${
                          active ? 'text-white' : 'text-white/55 hover:text-white/85'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="transport-thumb"
                            transition={springTransition}
                            className="absolute inset-0 rounded-[9px] apple-segmented-thumb"
                          />
                        )}
                        {m === 'usb' && <Usb className="relative z-10 w-3 h-3" />}
                        {m === 'wifi' && <Wifi className="relative z-10 w-3 h-3" />}
                        <span className="relative z-10">{label}</span>
                      </button>
                    );
                  })}
                </div>

                {activeDevice.transports.includes('USB') && !activeDevice.wifi_enabled && (
                  <button
                    type="button"
                    onClick={handleEnableWifi}
                    disabled={busy}
                    className="apple-btn-blue rounded-xl px-2.5 py-1.5 text-[11px] font-medium flex items-center gap-1.5"
                  >
                    <Wifi className="w-3.5 h-3.5" />
                    Wi-Fi Aç
                  </button>
                )}

                {activeDevice.wifi_enabled && (
                  <span
                    title="Kablosuz Wi-Fi eşitleme hazır"
                    className="type-caption px-2.5 py-1 rounded-lg bg-[#30d158]/14 border border-[#30d158]/30 text-[#66e687] font-medium flex items-center gap-1"
                  >
                    <Wifi className="w-3 h-3" />
                    Wi-Fi
                  </span>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setAmbientWallpaper((v) => !v)}
              className={`w-8 h-8 rounded-xl flex items-center justify-center transition ${
                ambientWallpaper
                  ? 'apple-btn text-white'
                  : 'text-white/40 hover:text-white/75 hover:bg-white/5'
              }`}
              title="Duvar kağıdı ortam yansıması"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                loadDevices();
                if (selectedUdid) loadDeviceState(selectedUdid, transport);
              }}
              className="w-8 h-8 rounded-xl apple-btn flex items-center justify-center"
              title="Cihazı yenile"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area — zero layout shift when dirty */}
      <main className="relative z-10 flex-1 min-h-0 overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          {tab === 'mirror' && (
            <motion.div
              key="mirror"
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              className="h-full grid grid-cols-1 lg:grid-cols-[430px_1fr] gap-5 px-5 pt-2 pb-5 overflow-y-auto lg:overflow-hidden"
            >
              <div className="flex items-center justify-center min-h-0">
                {loading && !layout ? (
                  <div className="apple-panel rounded-3xl px-8 py-7 flex flex-col items-center gap-3 text-white/70 text-xs">
                    <Loader2 className="w-5 h-5 animate-spin text-[#0a84ff]" />
                    Ana ekran okunuyor…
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
                  <div className="apple-panel rounded-2xl px-5 py-3 text-xs text-white/60">
                    Bağlı bir iPhone seçin.
                  </div>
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
            </motion.div>
          )}

          {tab === 'screentime' && (
            <motion.div
              key="screentime"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="h-full overflow-y-auto scroll-fade-y"
            >
              <ScreenTimePanel
                udid={selectedUdid}
                transport={transport}
                apps={apps}
                refreshKey={screenTimeRefresh}
                onNotify={showToast}
              />
            </motion.div>
          )}

          {tab === 'video' && (
            <motion.div
              key="video"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="h-full overflow-y-auto lg:overflow-hidden"
            >
              <VideoMirrorTab sendWs={sendWs} onNotify={showToast} />
            </motion.div>
          )}

          {tab === 'backups' && (
            <motion.div
              key="backups"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="h-full overflow-y-auto scroll-fade-y"
            >
              <BackupPanel
                backups={backups}
                udid={selectedUdid}
                onCreateBackup={handleCreateBackup}
                onRestoreBackup={handleRestoreBackup}
                busy={busy}
              />
            </motion.div>
          )}

          {tab === 'mcp' && (
            <motion.div
              key="mcp"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="h-full overflow-y-auto scroll-fade-y"
            >
              <McpPanel />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Floating Bottom Commit Bar (§16 Agency: easy undo + zero layout shift!) */}
      <AnimatePresence>
        {dirty && tab === 'mirror' && (
          <motion.div
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.97 }}
            transition={springTransition}
            className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 apple-toolbar rounded-2xl px-4 py-2.5 flex items-center gap-4 text-xs"
          >
            <div className="flex items-center gap-2 text-white/90">
              <span className="w-2 h-2 rounded-full bg-[#ff9f0a]" />
              <span className="font-medium">Uygulanmamış düzen değişiklikleri</span>
              <span className="text-white/50 hidden sm:inline">· Otomatik yedek alınır</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDiscard}
                disabled={busy}
                className="apple-btn rounded-xl px-3 py-1.5 text-xs font-medium flex items-center gap-1.5"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Geri Al
              </button>
              <button
                type="button"
                onClick={handleApply}
                disabled={busy}
                className="apple-btn-green rounded-xl px-4 py-1.5 text-xs font-semibold flex items-center gap-1.5"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                iPhone’a Uygula
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Spring Toast (§12 Materialize, don't just fade) */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.text}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
            transition={springTransition}
            className="fixed bottom-5 right-5 z-50 max-w-sm apple-toolbar rounded-2xl px-4 py-3 text-xs flex items-center gap-2.5"
          >
            {toast.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-[#30d158] shrink-0" />
            ) : toast.kind === 'err' ? (
              <AlertTriangle className="w-4 h-4 text-[#ff453a] shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[#0a84ff] shrink-0" />
            )}
            <span className="text-white/95 leading-snug">{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

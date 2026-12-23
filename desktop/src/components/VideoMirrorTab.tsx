import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bluetooth,
  Camera,
  CheckCircle2,
  Home,
  Keyboard,
  Layers,
  Lock,
  MonitorPlay,
  MousePointerClick,
  Play,
  RefreshCw,
  Search,
  Send,
  Square,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CaptureWindowSource, RemoteControlStatus, VideoMirrorStatus } from '../lib/types';

interface VideoMirrorTabProps {
  sendWs: (payload: Record<string, any>) => void;
  onNotify: (kind: 'ok' | 'err' | 'info', text: string) => void;
}

function browserKeyToHid(e: KeyboardEvent): { mod: number; code: number } | null {
  let mod = 0;
  if (e.ctrlKey) mod |= 0x01;
  if (e.shiftKey) mod |= 0x02;
  if (e.altKey) mod |= 0x04;
  if (e.metaKey) mod |= 0x08;

  const c = e.code;
  if (c.startsWith('Key') && c.length === 4) {
    const ch = c.charCodeAt(3) - 65;
    if (ch >= 0 && ch < 26) return { mod, code: 0x04 + ch };
  }
  if (c.startsWith('Digit') && c.length === 6) {
    const d = c.charCodeAt(5) - 48;
    if (d === 0) return { mod, code: 0x27 };
    if (d >= 1 && d <= 9) return { mod, code: 0x1e + (d - 1) };
  }
  const special: Record<string, number> = {
    Enter: 0x28,
    Backspace: 0x2a,
    Tab: 0x2b,
    Space: 0x2c,
    Minus: 0x2d,
    Equal: 0x2e,
    BracketLeft: 0x2f,
    BracketRight: 0x30,
    Backslash: 0x31,
    Semicolon: 0x33,
    Quote: 0x34,
    Backquote: 0x35,
    Comma: 0x36,
    Period: 0x37,
    Slash: 0x38,
    ArrowRight: 0x4f,
    ArrowLeft: 0x50,
    ArrowDown: 0x51,
    ArrowUp: 0x52,
  };
  if (special[c]) return { mod, code: special[c] };
  return null;
}

export const VideoMirrorTab: React.FC<VideoMirrorTabProps> = ({ sendWs, onNotify }) => {
  const [videoStatus, setVideoStatus] = useState<VideoMirrorStatus | null>(null);
  const [remoteStatus, setRemoteStatus] = useState<RemoteControlStatus | null>(null);
  const [windows, setWindows] = useState<CaptureWindowSource[]>([]);
  const [selectedWinId, setSelectedWinId] = useState<string>('');
  const [streamActive, setStreamActive] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [sensitivity, setSensitivity] = useState<number>(1.3);
  const [textInput, setTextInput] = useState('');
  const [busyVideo, setBusyVideo] = useState(false);
  const [busyBle, setBusyBle] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const buttonsMaskRef = useRef<number>(0);
  const sensitivityRef = useRef<number>(sensitivity);
  sensitivityRef.current = sensitivity;

  const refreshWindows = useCallback(async () => {
    if (!window.phonDesktop?.listWindows) return;
    try {
      const list = await window.phonDesktop.listWindows();
      setWindows(list);
      if (!selectedWinId && list.length > 0) {
        const autoMatch = list.find((w) =>
          /uxplay|airplay|gstreamer|direct3d|d3d11|d3d12|opengl|raop/i.test(w.name)
        );
        if (autoMatch) setSelectedWinId(autoMatch.id);
      }
    } catch {
      // ignore
    }
  }, [selectedWinId]);

  const refreshAll = useCallback(async () => {
    try {
      const [vs, rs] = await Promise.all([api.videoStatus(), api.remoteStatus()]);
      setVideoStatus(vs);
      setRemoteStatus(rs);
    } catch {
      // ignore
    }
    refreshWindows();
  }, [refreshWindows]);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 2500);
    return () => clearInterval(timer);
  }, [refreshAll]);

  const attachWindowStream = useCallback(
    async (winId: string) => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (!winId) {
        setStreamActive(false);
        return;
      }
      try {
        const stream = await (navigator.mediaDevices as any).getUserMedia({
          audio: false,
          video: {
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: winId,
              maxFrameRate: 60,
            },
          },
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setStreamActive(true);
      } catch (err: any) {
        setStreamActive(false);
        onNotify('err', `Pencere yakalanamadı: ${err.message || err}`);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    attachWindowStream(selectedWinId);
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [selectedWinId, attachWindowStream]);

  useEffect(() => {
    const onLockChange = () => {
      const locked = document.pointerLockElement === surfaceRef.current;
      setPointerLocked(locked);
      if (!locked && buttonsMaskRef.current !== 0) {
        buttonsMaskRef.current = 0;
        sendWs({ type: 'mouse', btn: 0, dx: 0, dy: 0, wheel: 0 });
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== surfaceRef.current) return;
      const mult = sensitivityRef.current;
      let remX = Math.round(e.movementX * mult);
      let remY = Math.round(e.movementY * mult);
      if (remX === 0 && remY === 0) return;

      while (remX !== 0 || remY !== 0) {
        const stepX = Math.max(-127, Math.min(127, remX));
        const stepY = Math.max(-127, Math.min(127, remY));
        sendWs({ type: 'mouse', btn: buttonsMaskRef.current, dx: stepX, dy: stepY, wheel: 0 });
        remX -= stepX;
        remY -= stepY;
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (document.pointerLockElement !== surfaceRef.current) return;
      e.preventDefault();
      if (e.button === 0) buttonsMaskRef.current |= 1;
      if (e.button === 2) buttonsMaskRef.current |= 2;
      if (e.button === 1) buttonsMaskRef.current |= 4;
      sendWs({ type: 'mouse', btn: buttonsMaskRef.current, dx: 0, dy: 0, wheel: 0 });
    };

    const onMouseUp = (e: MouseEvent) => {
      if (document.pointerLockElement !== surfaceRef.current) return;
      e.preventDefault();
      if (e.button === 0) buttonsMaskRef.current &= ~1;
      if (e.button === 2) buttonsMaskRef.current &= ~2;
      if (e.button === 1) buttonsMaskRef.current &= ~4;
      sendWs({ type: 'mouse', btn: buttonsMaskRef.current, dx: 0, dy: 0, wheel: 0 });
    };

    const onWheel = (e: WheelEvent) => {
      if (document.pointerLockElement !== surfaceRef.current) return;
      e.preventDefault();
      const wheel = Math.max(-30, Math.min(30, Math.round(-e.deltaY / 25)));
      if (wheel !== 0) sendWs({ type: 'mouse', btn: buttonsMaskRef.current, dx: 0, dy: 0, wheel });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (document.pointerLockElement !== surfaceRef.current) return;
      if (e.key === 'Escape') {
        document.exitPointerLock();
        return;
      }
      const mapped = browserKeyToHid(e);
      if (mapped) {
        e.preventDefault();
        sendWs({ type: 'key', mod: mapped.mod, code: mapped.code });
      }
    };

    document.addEventListener('pointerlockchange', onLockChange);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerlockchange', onLockChange);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sendWs]);

  const handleSurfaceClick = () => {
    if (!remoteStatus?.advertising) {
      onNotify('info', 'Önce sağdan "Bluetooth Kumandayı Başlat" düğmesine basın.');
    }
    surfaceRef.current?.requestPointerLock?.();
  };

  const handleVideoStart = async () => {
    setBusyVideo(true);
    try {
      const s = await api.videoStart('Phon Designer');
      setVideoStatus(s);
      if (s.error) onNotify('err', s.error);
      else onNotify('ok', 'AirPlay alıcısı başlatıldı.');
      setTimeout(refreshWindows, 1500);
    } catch (err: any) {
      onNotify('err', err.message);
    } finally {
      setBusyVideo(false);
    }
  };

  const handleVideoStop = async () => {
    setBusyVideo(true);
    try {
      setVideoStatus(await api.videoStop());
    } finally {
      setBusyVideo(false);
    }
  };

  const handleBleStart = async () => {
    setBusyBle(true);
    try {
      const s = await api.remoteStart();
      setRemoteStatus(s);
      if (s.last_error) onNotify('err', s.last_error);
      else onNotify('ok', `Bluetooth HID yayını aktif (${s.pc_name || 'PC'}).`);
    } catch (err: any) {
      onNotify('err', err.message);
    } finally {
      setBusyBle(false);
    }
  };

  const handleBleStop = async () => {
    setBusyBle(true);
    try {
      setRemoteStatus(await api.remoteStop());
    } finally {
      setBusyBle(false);
    }
  };

  const triggerAction = async (action: string) => {
    try {
      if (!remoteStatus?.advertising) setRemoteStatus(await api.remoteStart());
      await api.remoteAction(action);
    } catch (err: any) {
      onNotify('err', err.message);
    }
  };

  const handleSendText = async () => {
    if (!textInput) return;
    try {
      if (!remoteStatus?.advertising) setRemoteStatus(await api.remoteStart());
      await api.remoteType(textInput);
      setTextInput('');
    } catch (err: any) {
      onNotify('err', err.message);
    }
  };

  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-[430px_1fr] gap-5 px-5 pt-2 pb-5 overflow-y-auto lg:overflow-hidden">
      {/* LEFT: Live Embedded Screen & Direct Trackpad */}
      <div className="flex flex-col items-center justify-center gap-3 min-h-0">
        <div className="apple-toolbar rounded-xl px-3.5 py-1.5 text-[11px] flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full ${
              pointerLocked
                ? 'bg-[#30d158]'
                : remoteStatus?.connected
                  ? 'bg-[#0a84ff]'
                  : 'bg-white/30'
            }`}
          />
          <span className="text-white/85">
            {pointerLocked
              ? 'Fare & Klavye iPhone’da aktif · Çıkmak için ESC'
              : 'Kontrol etmek için telefon ekranına tıklayın'}
          </span>
        </div>

        <div
          ref={surfaceRef}
          onClick={handleSurfaceClick}
          onContextMenu={(e) => e.preventDefault()}
          className={`relative rounded-[52px] p-[10px] iphone-titanium-bezel cursor-crosshair select-none transition-shadow ${
            pointerLocked ? 'ring-2 ring-[#30d158]/80' : ''
          }`}
          style={{ width: 354, height: 722 }}
        >
          <div className="relative w-full h-full rounded-[42px] overflow-hidden bg-[#0c0e16] flex flex-col items-center justify-center ring-1 ring-black/75">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-contain bg-black ${streamActive ? 'block' : 'hidden'}`}
            />

            {!streamActive && (
              <div className="px-7 text-center space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-white/[0.08] border border-white/[0.12] flex items-center justify-center">
                  <MousePointerClick className="w-5 h-5 text-[#5cb0ff]" />
                </div>
                <div className="text-sm type-title text-white">Canlı Ekran & Trackpad</div>
                <p className="text-xs text-white/60 leading-relaxed">
                  Bluetooth eşleştiğinde <strong>buraya tıklayarak</strong> iPhone imlecini yönetebilir, sürükleyebilir ve klavyenizle yazabilirsiniz.
                </p>
                <p className="type-caption text-[#7bc0ff]">
                  Canlı görüntüyü gömmek için sağdan UxPlay penceresini seçin.
                </p>
              </div>
            )}

            {pointerLocked && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/75 border border-[#30d158]/40 text-[10.5px] text-[#66e687] pointer-events-none">
                Kontrol Aktif · ESC
              </div>
            )}
          </div>
        </div>
      </div>

      {/* RIGHT: Control Deck */}
      <div className="apple-panel rounded-[24px] p-5 overflow-y-auto scroll-fade-y space-y-5">
        {/* Bluetooth LE HID */}
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#0a84ff]/16 border border-[#0a84ff]/30 flex items-center justify-center">
                <Bluetooth className="w-5 h-5 text-[#5cb0ff]" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-[14.5px] type-title text-white">Bluetooth LE HID Kontrolü</h2>
                  {remoteStatus?.connected ? (
                    <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-[#30d158]/16 text-[#66e687] font-medium">
                      iPhone Bağlı
                    </span>
                  ) : remoteStatus?.advertising ? (
                    <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-[#0a84ff]/18 text-[#7bc0ff]">
                      Eşleşme Bekleniyor ({remoteStatus.pc_name || 'PC'})
                    </span>
                  ) : (
                    <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-white/[0.06] text-white/50">
                      Kapalı
                    </span>
                  )}
                </div>
                <p className="type-caption text-white/52 mt-0.5">
                  Ek donanım gerekmeden Windows bilgisayarınızı Bluetooth Fare + Klavye olarak bağlar.
                </p>
              </div>
            </div>

            {!remoteStatus?.advertising ? (
              <button
                type="button"
                onClick={handleBleStart}
                disabled={busyBle || !remoteStatus?.supported}
                className="apple-btn-blue rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Bluetooth Kumandayı Başlat
              </button>
            ) : (
              <button
                type="button"
                onClick={handleBleStop}
                disabled={busyBle}
                className="apple-btn-red rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Yayını Durdur
              </button>
            )}
          </div>

          <div className="apple-row rounded-xl p-3.5 space-y-2 text-xs text-white/70">
            {(remoteStatus?.pairing_steps || []).map((step, i) => (
              <div key={i}>{step}</div>
            ))}
            <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-3">
              <span className="type-caption text-white/55 tabular-nums">
                İmleç Hassasiyeti: {sensitivity.toFixed(1)}x
              </span>
              <input
                type="range"
                min="0.5"
                max="2.5"
                step="0.1"
                value={sensitivity}
                onChange={(e) => setSensitivity(parseFloat(e.target.value))}
                className="w-40 accent-[#0a84ff]"
              />
            </div>
          </div>
        </div>

        {/* Hardware / System Quick Buttons */}
        <div className="space-y-2.5">
          <div className="text-xs type-title text-white">Hızlı iPhone Tuşları</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button type="button" onClick={() => triggerAction('home')} className="apple-btn rounded-xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5">
              <Home className="w-3.5 h-3.5 text-[#5cb0ff]" />
              Ana Ekran
            </button>
            <button type="button" onClick={() => triggerAction('app_switcher')} className="apple-btn rounded-xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#b4b3ff]" />
              Uygulamalar
            </button>
            <button type="button" onClick={() => triggerAction('spotlight')} className="apple-btn rounded-xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5">
              <Search className="w-3.5 h-3.5 text-[#5cb0ff]" />
              Spotlight
            </button>
            <button type="button" onClick={() => triggerAction('screenshot')} className="apple-btn rounded-xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5">
              <Camera className="w-3.5 h-3.5 text-[#66e687]" />
              Ekran Görüntüsü
            </button>
            <button type="button" onClick={() => triggerAction('vol_down')} className="apple-btn rounded-xl py-2 px-3 text-xs font-medium flex items-center justify-center gap-1.5">
              <Volume1 className="w-3.5 h-3.5" />
              Ses -
            </button>
            <button type="button" onClick={() => triggerAction('mute')} className="apple-btn rounded-xl py-2 px-3 text-xs font-medium flex items-center justify-center gap-1.5">
              <VolumeX className="w-3.5 h-3.5" />
              Sessiz
            </button>
            <button type="button" onClick={() => triggerAction('vol_up')} className="apple-btn rounded-xl py-2 px-3 text-xs font-medium flex items-center justify-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5" />
              Ses +
            </button>
            <button type="button" onClick={() => triggerAction('lock')} className="apple-btn rounded-xl py-2 px-3 text-xs font-medium flex items-center justify-center gap-1.5 hover:text-[#ff453a]">
              <Lock className="w-3.5 h-3.5" />
              Kilitle
            </button>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <div className="relative flex-1">
              <Keyboard className="w-3.5 h-3.5 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSendText()}
                placeholder="iPhone’a metin yazdır…"
                className="apple-input w-full rounded-xl pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={handleSendText}
              className="apple-btn-blue rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              Yazdır
            </button>
            <button
              type="button"
              onClick={() => triggerAction('enter')}
              className="apple-btn rounded-xl px-3 py-2 text-xs"
            >
              Enter
            </button>
          </div>
        </div>

        {/* AirPlay Receiver & Window Embed */}
        <div className="pt-4 border-t border-white/[0.07] space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5">
              <MonitorPlay className="w-4 h-4 text-[#0a84ff]" />
              <span className="text-xs type-title text-white">Canlı Görüntü (UxPlay / AirPlay)</span>
              {videoStatus?.installed ? (
                <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-[#30d158]/16 text-[#66e687] flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  {videoStatus.running ? 'Çalışıyor' : 'Hazır'}
                </span>
              ) : (
                <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-[#ff9f0a]/16 text-[#ffc46b] flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" />
                  Kurulu Değil
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {!videoStatus?.running ? (
                <button
                  type="button"
                  onClick={handleVideoStart}
                  disabled={busyVideo || !videoStatus?.installed}
                  className="apple-btn rounded-xl px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
                >
                  <Play className="w-3 h-3 fill-current" />
                  UxPlay’i Aç
                </button>
              ) : !videoStatus?.external_running ? (
                <button
                  type="button"
                  onClick={handleVideoStop}
                  disabled={busyVideo}
                  className="apple-btn-red rounded-xl px-3 py-1.5 text-xs font-medium flex items-center gap-1.5"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Kapat
                </button>
              ) : null}
              <button
                type="button"
                onClick={refreshAll}
                className="w-8 h-8 rounded-xl apple-btn flex items-center justify-center"
                title="Yenile"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {videoStatus?.binary_path && (
            <div className="type-caption text-white/45 truncate">
              Alıcı: <code className="text-white/70">{videoStatus.binary_path}</code>
            </div>
          )}

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={selectedWinId}
              onChange={(e) => setSelectedWinId(e.target.value)}
              className="apple-input rounded-xl px-3 py-1.5 text-xs flex-1 min-w-[220px] cursor-pointer"
            >
              <option value="">Soldaki çerçeveye gömülecek AirPlay penceresini seçin…</option>
              {windows.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            {selectedWinId && (
              <button
                type="button"
                onClick={() => setSelectedWinId('')}
                className="apple-btn rounded-xl px-3 py-1.5 text-xs"
              >
                Ayır
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

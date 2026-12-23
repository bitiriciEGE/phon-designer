import React, { useEffect, useState } from 'react';
import { MonitorPlay, Play, RefreshCw, Square, Terminal, AlertCircle, CheckCircle2 } from 'lucide-react';
import { api } from '../lib/api';
import type { VideoMirrorStatus } from '../lib/types';

export const VideoMirrorTab: React.FC = () => {
  const [status, setStatus] = useState<VideoMirrorStatus | null>(null);
  const [serverName, setServerName] = useState('Phon Designer');
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    try {
      const s = await api.videoStatus();
      setStatus(s);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, []);

  const handleStart = async () => {
    setLoading(true);
    try {
      const s = await api.videoStart(serverName);
      setStatus(s);
    } finally {
      setLoading(false);
    }
  };

  const handleStop = async () => {
    setLoading(true);
    try {
      const s = await api.videoStop();
      setStatus(s);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <div className="bg-zinc-950/70 border border-zinc-800 rounded-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <MonitorPlay className="w-5 h-5 text-sky-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-100">Canlı Video Mirror (UxPlay / AirPlay)</h2>
              <p className="text-xs text-zinc-400">
                iPhone ekranını 60 FPS canlı görüntü ve ses olarak Windows'a yansıtır (Wi-Fi veya USB Kişisel Erişim Noktası üzerinden).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={refresh}
            className="p-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {/* Status Banner */}
        {status && (
          <div
            className={`rounded-xl border px-4 py-3 flex items-center gap-3 text-xs ${
              status.running
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : status.installed
                  ? 'bg-zinc-900 border-zinc-700 text-zinc-300'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
            }`}
          >
            {status.running ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
            )}
            <div className="flex-1">
              {status.running
                ? `AirPlay alıcısı çalışıyor: "${status.server_name}" (PID: ${status.pid}). iPhone Denetim Merkezi → Ekran Yansıtma bölümünden seçebilirsiniz.`
                : status.installed
                  ? `uxplay.exe hazır: ${status.binary_path}`
                  : `uxplay.exe henüz kurulu değil. Windows UxPlay ikilisini "${status.expected_dir}" klasörüne yerleştirin veya sistem PATH'ine ekleyin.`}
            </div>
          </div>
        )}

        {/* Controls */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2">
            <span className="text-xs text-zinc-400">AirPlay Adı:</span>
            <input
              value={serverName}
              onChange={(e) => setServerName(e.target.value)}
              className="bg-transparent text-xs text-zinc-100 outline-none w-40"
              disabled={status?.running}
            />
          </div>
          {!status?.running ? (
            <button
              type="button"
              onClick={handleStart}
              disabled={loading || !status?.installed}
              className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-zinc-950 text-xs font-semibold flex items-center gap-2 transition"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Canlı Mirror'ı Başlat
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStop}
              disabled={loading}
              className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold flex items-center gap-2 transition"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Durdur
            </button>
          )}
        </div>

        {/* Setup Guide */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-2">
          <h3 className="text-xs font-semibold text-zinc-200">Kurulum ve Bağlantı Rehberi</h3>
          <ul className="space-y-1.5 text-xs text-zinc-400">
            {(status?.setup_guide || []).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          {status?.note && <p className="text-[11px] text-zinc-500 pt-2 border-t border-zinc-800">{status.note}</p>}
        </div>

        {/* Live Logs */}
        <div className="bg-black/60 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-3 py-2 border-b border-zinc-800 flex items-center gap-2 text-[11px] text-zinc-400">
            <Terminal className="w-3.5 h-3.5" />
            UxPlay Kayıtları
          </div>
          <div className="p-3 h-44 overflow-y-auto font-mono text-[11px] text-zinc-300 space-y-1">
            {status?.logs && status.logs.length > 0 ? (
              status.logs.map((l, i) => <div key={i}>{l}</div>)
            ) : (
              <div className="text-zinc-600">Henüz kayıt yok.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

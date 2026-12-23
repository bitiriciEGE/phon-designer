import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  BarChart3,
  ChevronDown,
  Clock,
  Cloud,
  ImageUp,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api, iconUrl } from '../lib/api';
import type { AppInfo, ScreenTimeReport, TransportMode } from '../lib/types';

interface ScreenTimePanelProps {
  udid: string;
  transport: TransportMode;
  apps: AppInfo[];
  refreshKey: number;
  onNotify: (kind: 'ok' | 'err' | 'info', text: string) => void;
}

export const ScreenTimePanel: React.FC<ScreenTimePanelProps> = ({
  udid,
  transport,
  apps,
  refreshKey,
  onNotify,
}) => {
  const prefersReduced = useReducedMotion();
  const [days, setDays] = useState<1 | 7 | 30>(7);
  const [report, setReport] = useState<ScreenTimeReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [manualApp, setManualApp] = useState('');
  const [manualMinutes, setManualMinutes] = useState('30');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadReport = useCallback(async () => {
    if (!udid) return;
    setLoading(true);
    try {
      const res = await api.getScreenTime(udid, days, transport);
      setReport(res);
    } catch (err: any) {
      onNotify('err', `Ekran Süresi alınamadı: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }, [udid, days, transport, onNotify]);

  useEffect(() => {
    loadReport();
  }, [loadReport, refreshKey]);

  const handleUploadScreenshot = async (file: File) => {
    if (!file || !udid) return;
    if (file.size > 10 * 1024 * 1024) {
      onNotify('err', 'Görsel 10 MB sınırını aşıyor.');
      return;
    }
    setOcrBusy(true);
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Dosya okunamadı.'));
        reader.readAsDataURL(file);
      });
      const res = await api.ocrScreenTime(udid, b64, undefined, transport);
      setReport(res.report);
      if (res.saved_count > 0) {
        onNotify('ok', `Ekran görüntüsünden ${res.saved_count} uygulama süresi aktarıldı.`);
      } else {
        onNotify('info', 'Eşleşen süre satırı bulunamadı. Daha net bir ekran görüntüsü deneyin.');
      }
    } catch (err: any) {
      onNotify('err', `OCR hatası: ${err.message}`);
    } finally {
      setOcrBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleManualAdd = async () => {
    const name = manualApp.trim();
    const mins = parseFloat(manualMinutes);
    if (!name || Number.isNaN(mins) || mins <= 0) {
      onNotify('err', 'Geçerli bir uygulama adı ve dakika girin.');
      return;
    }
    const matched = apps.find((a) => a.display_name.toLowerCase() === name.toLowerCase());
    try {
      const res = await api.importScreenTime(
        udid,
        [{ app_name: name, bundle_id: matched?.bundle_id, minutes: mins }],
        transport
      );
      setReport(res.report);
      setManualApp('');
      onNotify('ok', `${name} (${mins} dk) eklendi.`);
    } catch (err: any) {
      onNotify('err', err.message);
    }
  };

  const handleClear = async () => {
    try {
      await api.clearScreenTime(udid);
      await loadReport();
      onNotify('info', 'Kayıtlı Ekran Süresi verileri temizlendi.');
    } catch (err: any) {
      onNotify('err', err.message);
    }
  };

  const maxDaily = Math.max(1, ...(report?.daily_totals.map((d) => d.minutes) || [1]));
  const maxApp = Math.max(1, ...(report?.top_apps.map((a) => a.minutes) || [1]));
  const topCat = report?.by_category[0];
  const spring = prefersReduced ? { duration: 0.14 } : { type: 'spring' as const, bounce: 0, duration: 0.3 };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-5">
      {/* Header */}
      <div className="apple-panel rounded-[22px] p-5 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#0a84ff]/16 border border-[#0a84ff]/30 flex items-center justify-center">
            <Clock className="w-5 h-5 text-[#5cb0ff]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] type-title text-white">Ekran Süresi</h2>
              {report?.using_demo_data && (
                <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-[#0a84ff]/18 text-[#7bc0ff]">
                  Demo
                </span>
              )}
            </div>
            <p className="type-caption text-white/55 mt-0.5">
              7/24 iCloud Kestirmeler, yerel Windows OCR ekran görüntüsü ve MCP entegrasyonu
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="apple-segmented rounded-xl p-0.5 flex items-center text-[11px]">
            {([1, 7, 30] as (1 | 7 | 30)[]).map((d) => {
              const active = days === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`relative px-3 py-1 rounded-[9px] font-medium transition-colors select-none ${
                    active ? 'text-white' : 'text-white/55 hover:text-white/85'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="st-days-thumb"
                      transition={spring}
                      className="absolute inset-0 rounded-[9px] apple-segmented-thumb"
                    />
                  )}
                  <span className="relative z-10">{d === 1 ? 'Bugün' : `${d} Gün`}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={loadReport}
            className="w-8 h-8 rounded-xl apple-btn flex items-center justify-center"
            title="Yenile"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="w-8 h-8 rounded-xl apple-btn flex items-center justify-center hover:text-[#ff453a]"
            title="Kayıtlı verileri temizle"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Optical Typography Metric Cards (§15) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="apple-panel rounded-[20px] p-4">
          <div className="type-caption text-white/50">Toplam Süre ({days === 1 ? 'Bugün' : `${days}G`})</div>
          <div className="text-[26px] type-display text-white mt-1.5">
            {report?.total_formatted || '0 dk'}
          </div>
        </div>
        <div className="apple-panel rounded-[20px] p-4">
          <div className="type-caption text-white/50">Günlük Ortalama</div>
          <div className="text-[26px] type-display text-[#5cb0ff] mt-1.5">
            {report?.daily_average_formatted || '0 dk'}
          </div>
        </div>
        <div className="apple-panel rounded-[20px] p-4">
          <div className="type-caption text-white/50">En Yoğun Kategori</div>
          <div className="text-[17px] type-title text-white mt-2 truncate tabular-nums">
            {topCat ? `${topCat.category} · %${topCat.share_pct}` : '—'}
          </div>
        </div>
        <div className="apple-panel rounded-[20px] p-4">
          <div className="type-caption text-white/50 flex items-center gap-1.5">
            <Cloud className="w-3.5 h-3.5 text-[#5cb0ff]" />
            iCloud Kestirmeler
          </div>
          <div className="text-xs font-medium text-white/85 mt-2.5 tabular-nums">
            {report?.sources.icloud_exists
              ? `Bağlı · ${report.sources.icloud_events_count} olay`
              : 'Dosya bekleniyor'}
          </div>
        </div>
      </div>

      {/* Daily Chart + Offline OCR Import */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4">
        <div className="apple-panel rounded-[22px] p-5 flex flex-col gap-4">
          <div className="flex items-center gap-2 text-xs type-title text-white">
            <BarChart3 className="w-4 h-4 text-[#0a84ff]" />
            Günlük Kullanım
          </div>
          <div className="flex items-end gap-2 h-40 pt-4">
            {(report?.daily_totals || []).map((d) => {
              const pct = d.minutes > 0 ? Math.max(8, Math.round((d.minutes / maxDaily) * 100)) : 3;
              const shortDate = d.date.slice(5);
              return (
                <div key={d.date} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                  <span className="text-[9.5px] text-white/48 tabular-nums">
                    {d.minutes > 0 ? `${Math.round(d.minutes)}d` : ''}
                  </span>
                  <motion.div
                    initial={false}
                    animate={{ height: `${pct}%` }}
                    transition={spring}
                    className={`w-full rounded-t-lg ${
                      d.minutes > 0 ? 'bg-[#0a84ff]' : 'bg-white/[0.08]'
                    }`}
                    title={`${d.date}: ${d.formatted}`}
                  />
                  <span className="text-[10px] text-white/48 tabular-nums">{shortDate}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="apple-panel rounded-[22px] p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-xs type-title text-white">Veri İçe Aktar (Yerel & Çevrimdışı)</h3>
            <p className="type-caption text-white/52 mt-1">
              iPhone <em>Ayarlar → Ekran Süresi</em> ekran görüntüsünü seçin; Windows 11 OCR veriyi cihazınızda yerel ayrıştırır.
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/bmp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUploadScreenshot(f);
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={ocrBusy}
            className="apple-btn-blue rounded-xl px-4 py-2.5 text-xs font-medium flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {ocrBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageUp className="w-4 h-4" />}
            {ocrBusy ? 'OCR ile okunuyor…' : 'Ekran Görüntüsü Yükle (OCR)'}
          </button>

          <div className="flex items-center gap-2">
            <input
              list="phon-apps-datalist"
              value={manualApp}
              onChange={(e) => setManualApp(e.target.value)}
              placeholder="Uygulama adı…"
              className="apple-input rounded-xl px-3 py-1.5 text-xs flex-1 min-w-0"
            />
            <datalist id="phon-apps-datalist">
              {apps.map((a) => (
                <option key={a.bundle_id} value={a.display_name} />
              ))}
            </datalist>
            <input
              type="number"
              min="1"
              max="1440"
              value={manualMinutes}
              onChange={(e) => setManualMinutes(e.target.value)}
              className="apple-input rounded-xl px-2.5 py-1.5 text-xs w-18 text-center tabular-nums"
              title="Dakika"
            />
            <button
              type="button"
              onClick={handleManualAdd}
              className="apple-btn rounded-xl w-8 h-8 flex items-center justify-center shrink-0"
              title="Ekle"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Top Apps & Categories */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-4">
        <div className="apple-panel rounded-[22px] p-5 space-y-3">
          <h3 className="text-xs type-title text-white">En Çok Kullanılan Uygulamalar</h3>
          {!report || report.top_apps.length === 0 ? (
            <div className="py-10 text-center text-xs text-white/45">
              Henüz Ekran Süresi verisi yok. Ekran görüntüsü yükleyin veya iCloud Kestirmeler kurun.
            </div>
          ) : (
            <div className="space-y-2">
              {report.top_apps.slice(0, 12).map((row) => {
                const widthPct = Math.max(4, Math.round((row.minutes / maxApp) * 100));
                return (
                  <div key={row.bundle_id || row.app_name} className="apple-row rounded-xl p-2.5 flex items-center gap-3">
                    {row.bundle_id ? (
                      <img
                        src={iconUrl(udid, row.bundle_id, transport)}
                        alt={row.app_name}
                        className="w-9 h-9 rounded-[10px] object-cover bg-white/5 ios-icon-shadow shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-[10px] bg-white/[0.08] flex items-center justify-center text-xs font-semibold text-white/75 shrink-0">
                        {row.app_name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium text-white truncate">{row.app_name}</span>
                          <span className="type-caption text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.06] text-white/55 shrink-0">
                            {row.category}
                          </span>
                        </div>
                        <span className="text-xs font-semibold text-white/90 tabular-nums shrink-0">
                          {row.formatted}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                        <motion.div
                          initial={false}
                          animate={{ width: `${widthPct}%` }}
                          transition={spring}
                          className="h-full rounded-full bg-[#0a84ff]"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4">
          {report && report.insights.length > 0 && (
            <div className="apple-panel rounded-[22px] p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs type-title text-white">
                <Sparkles className="w-4 h-4 text-[#ff9f0a]" />
                Odak & Düzen Önerileri
              </div>
              {report.insights.map((ins, i) => (
                <div
                  key={i}
                  className={`rounded-xl border p-3 text-xs ${
                    ins.kind === 'promote'
                      ? 'bg-[#30d158]/10 border-[#30d158]/25 text-white/90'
                      : 'bg-[#ff9f0a]/10 border-[#ff9f0a]/25 text-white/90'
                  }`}
                >
                  <div className="font-semibold">{ins.title}</div>
                  <div className="text-[11px] text-white/68 mt-0.5">{ins.detail}</div>
                </div>
              ))}
            </div>
          )}

          <div className="apple-panel rounded-[22px] p-5 space-y-3">
            <h3 className="text-xs type-title text-white">Kategori Dağılımı</h3>
            {!report || report.by_category.length === 0 ? (
              <div className="text-xs text-white/45 py-4 text-center">Kategori verisi yok.</div>
            ) : (
              <div className="space-y-2.5">
                {report.by_category.map((c) => (
                  <div key={c.category} className="space-y-1">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <span className="text-white/85">{c.category}</span>
                      <span className="text-white/52 tabular-nums">
                        {c.formatted} · %{c.share_pct}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                      <motion.div
                        initial={false}
                        animate={{ width: `${Math.max(4, c.share_pct)}%` }}
                        transition={spring}
                        className="h-full rounded-full bg-[#30d158]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Spring Collapsible iCloud Shortcuts Guide */}
      <div className="apple-panel rounded-[20px] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGuide((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-medium text-white hover:bg-white/[0.04] transition"
        >
          <span className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-[#0a84ff]" />
            7/24 Otomatik iCloud Kestirmeler (Shortcuts) Kurulum Rehberi
          </span>
          <motion.span
            animate={{ rotate: showGuide ? 180 : 0 }}
            transition={spring}
            className="text-white/55"
          >
            <ChevronDown className="w-4 h-4" />
          </motion.span>
        </button>
        <AnimatePresence initial={false}>
          {showGuide && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={spring}
              className="overflow-hidden"
            >
              <div className="px-5 pb-5 pt-2 space-y-2 text-xs text-white/70 border-t border-white/[0.06]">
                <div className="text-[11px] text-[#7bc0ff] font-mono bg-black/35 rounded-xl px-3 py-2 border border-white/[0.07]">
                  {report?.sources.icloud_path}
                </div>
                {(report?.shortcuts_guide || []).map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

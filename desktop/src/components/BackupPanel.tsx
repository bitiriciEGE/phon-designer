import React from 'react';
import { Archive, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import type { BackupRecord } from '../lib/types';

interface BackupPanelProps {
  backups: BackupRecord[];
  udid: string;
  onCreateBackup: () => void;
  onRestoreBackup: (backupId: string) => void;
  busy?: boolean;
}

const SOURCE_META: Record<BackupRecord['source'], { label: string; cls: string }> = {
  mcp: { label: 'MCP Ajanı', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
  manual: { label: 'Manuel', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  probe: { label: 'İlk Tarama', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  restore: { label: 'Geri Yükleme Öncesi', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
};

export const BackupPanel: React.FC<BackupPanelProps> = ({
  backups,
  udid,
  onCreateBackup,
  onRestoreBackup,
  busy,
}) => {
  return (
    <div className="max-w-4xl mx-auto p-6 space-y-4">
      <div className="flex items-center justify-between gap-4 bg-zinc-950/70 border border-zinc-800 rounded-2xl p-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Otomatik Yedekler & Geri Yükleme</h2>
            <p className="text-xs text-zinc-400">
              Her manuel veya MCP değişikliğinden önce tam snapshot otomatik olarak <code className="text-zinc-300">backups/</code> klasörüne kaydedilir.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCreateBackup}
          disabled={busy || !udid}
          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 transition"
        >
          <Save className="w-3.5 h-3.5" />
          Şimdi Yedek Al
        </button>
      </div>

      <div className="bg-zinc-950/70 border border-zinc-800 rounded-2xl overflow-hidden">
        {backups.length === 0 ? (
          <div className="p-12 text-center text-xs text-zinc-500 flex flex-col items-center gap-2">
            <Archive className="w-7 h-7 text-zinc-700" />
            Bu cihaz için henüz kayıtlı yedek yok.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {backups.map((b) => {
              const sm = SOURCE_META[b.source] || SOURCE_META.manual;
              const dateStr = b.created_at
                ? new Date(b.created_at).toLocaleString('tr-TR')
                : b.id;
              return (
                <div key={b.id} className="p-4 flex items-center justify-between gap-4 hover:bg-zinc-900/40 transition">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-zinc-100">{b.reason || 'Ana ekran yedeği'}</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border ${sm.cls}`}>
                        {sm.label}
                      </span>
                      {b.ios_version && (
                        <span className="text-[10px] text-zinc-500">iOS {b.ios_version}</span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400 flex items-center gap-3 flex-wrap">
                      <span>{dateStr}</span>
                      <span>·</span>
                      <span>{b.dock_count} Dock</span>
                      <span>{b.page_count} Sayfa</span>
                      <span>{b.folder_count} Klasör</span>
                      <span>{b.app_count} Uygulama</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRestoreBackup(b.id)}
                    disabled={busy}
                    className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-amber-500 hover:text-zinc-950 border border-zinc-700 text-zinc-200 text-xs font-medium flex items-center gap-1.5 transition shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Geri Yükle
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

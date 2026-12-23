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
  mcp: { label: 'MCP Ajanı', cls: 'bg-[#5e5ce6]/22 text-[#b4b3ff]' },
  manual: { label: 'Manuel', cls: 'bg-[#0a84ff]/18 text-[#7bc0ff]' },
  probe: { label: 'İlk Tarama', cls: 'bg-[#30d158]/16 text-[#66e687]' },
  restore: { label: 'Geri Yükleme Öncesi', cls: 'bg-[#ff9f0a]/16 text-[#ffc46b]' },
};

export const BackupPanel: React.FC<BackupPanelProps> = ({
  backups,
  udid,
  onCreateBackup,
  onRestoreBackup,
  busy,
}) => {
  return (
    <div className="max-w-4xl mx-auto p-6 space-y-5">
      <div className="apple-panel rounded-[22px] p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#30d158]/15 border border-[#30d158]/30 flex items-center justify-center">
            <ShieldCheck className="w-5 h-5 text-[#66e687]" />
          </div>
          <div>
            <h2 className="text-[15px] type-title text-white">Yedekler & Geri Yükleme</h2>
            <p className="type-caption text-white/55 mt-0.5">
              Her manuel veya MCP değişikliğinden önce tam snapshot otomatik olarak kaydedilir.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCreateBackup}
          disabled={busy || !udid}
          className="apple-btn-green rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 shrink-0"
        >
          <Save className="w-3.5 h-3.5" />
          Yedek Al
        </button>
      </div>

      <div className="apple-panel rounded-[22px] p-3">
        {backups.length === 0 ? (
          <div className="p-12 text-center text-xs text-white/45 flex flex-col items-center gap-2">
            <Archive className="w-7 h-7 text-white/25" />
            Bu cihaz için kayıtlı yedek yok.
          </div>
        ) : (
          <div className="space-y-2">
            {backups.map((b) => {
              const sm = SOURCE_META[b.source] || SOURCE_META.manual;
              const dateStr = b.created_at
                ? new Date(b.created_at).toLocaleString('tr-TR')
                : b.id;
              return (
                <div
                  key={b.id}
                  className="apple-row rounded-xl p-4 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-white">
                        {b.reason || 'Ana ekran yedeği'}
                      </span>
                      <span className={`type-caption text-[10px] px-2 py-0.5 rounded-md ${sm.cls}`}>
                        {sm.label}
                      </span>
                      {b.ios_version && (
                        <span className="type-caption text-[10px] text-white/45 tabular-nums">
                          iOS {b.ios_version}
                        </span>
                      )}
                    </div>
                    <div className="type-caption text-[11px] text-white/52 flex items-center gap-2.5 flex-wrap tabular-nums">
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
                    className="apple-btn rounded-xl px-3.5 py-1.5 text-xs font-medium flex items-center gap-1.5 shrink-0"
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

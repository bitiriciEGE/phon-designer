import React, { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { FolderPlus, Plus, Search, Sparkles } from 'lucide-react';
import { iconUrl } from '../lib/api';
import type { AnalysisReport, AppInfo, TransportMode } from '../lib/types';

interface AppCatalogProps {
  udid: string;
  transport: TransportMode;
  apps: AppInfo[];
  analysis: AnalysisReport | null;
  activeFolderOpen: boolean;
  onAddAppToPage: (app: AppInfo) => void;
  onAddAppToOpenFolder: (app: AppInfo) => void;
  onAutoOrganizePreview: () => void;
  busy?: boolean;
}

type FilterMode = 'all' | 'homescreen' | 'loose' | 'library';

export const AppCatalog: React.FC<AppCatalogProps> = ({
  udid,
  transport,
  apps,
  analysis,
  activeFolderOpen,
  onAddAppToPage,
  onAddAppToOpenFolder,
  onAutoOrganizePreview,
  busy,
}) => {
  const prefersReduced = useReducedMotion();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('Tümü');

  const categories = useMemo(() => {
    const set = new Set(apps.map((a) => a.category));
    return ['Tümü', ...Array.from(set).sort()];
  }, [apps]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps.filter((a) => {
      if (filter === 'homescreen' && !a.location) return false;
      if (filter === 'loose' && a.location?.zone !== 'page') return false;
      if (filter === 'library' && a.location) return false;
      if (categoryFilter !== 'Tümü' && a.category !== categoryFilter) return false;
      if (q && !a.display_name.toLowerCase().includes(q) && !a.bundle_id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [apps, search, filter, categoryFilter]);

  const locationBadge = (app: AppInfo) => {
    if (!app.location) {
      return (
        <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-white/[0.06] text-white/55">
          App Library
        </span>
      );
    }
    if (app.location.zone === 'dock') {
      return (
        <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-[#30d158]/16 text-[#66e687]">
          Dock
        </span>
      );
    }
    if (app.location.zone === 'folder') {
      return (
        <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-[#5e5ce6]/22 text-[#b4b3ff] truncate max-w-[100px]">
          {app.location.folder_name}
        </span>
      );
    }
    return (
      <span className="type-caption text-[10px] px-2 py-0.5 rounded-md bg-[#0a84ff]/18 text-[#7bc0ff]">
        Sayfa {(app.location.page_index ?? 0) + 1}
      </span>
    );
  };

  const filterTabs: [FilterMode, string][] = [
    ['all', 'Tümü'],
    ['homescreen', 'Ana Ekranda'],
    ['loose', 'Klasörsüz'],
    ['library', 'App Library'],
  ];

  const spring = prefersReduced ? { duration: 0.14 } : { type: 'spring' as const, bounce: 0, duration: 0.3 };

  return (
    <div className="apple-panel flex flex-col h-full rounded-[24px] overflow-hidden">
      {/* Header */}
      <div className="p-5 pb-4 flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] type-title text-white">Uygulamalar</h2>
            <p className="type-caption text-white/55 mt-0.5 tabular-nums">
              {analysis
                ? `${analysis.summary.total_user_apps} kullanıcı · ${analysis.summary.on_homescreen} ana ekranda · ${analysis.summary.in_app_library} App Library`
                : `${apps.length} uygulama`}
            </p>
          </div>
          <button
            type="button"
            onClick={onAutoOrganizePreview}
            disabled={busy || !analysis?.suggested_folders.length}
            className="apple-btn-blue rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40 shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Otomatik Kategorile
          </button>
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Uygulama veya bundle ID ara…"
            className="apple-input w-full rounded-xl pl-9 pr-3.5 py-2 text-xs placeholder:text-white/35"
          />
        </div>

        {/* Interruptible Sliding Filter Control + Category Select */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="apple-segmented rounded-xl p-0.5 flex items-center gap-0.5">
            {filterTabs.map(([key, label]) => {
              const active = filter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`relative px-2.5 py-1 rounded-[9px] text-[11px] font-medium transition-colors select-none ${
                    active ? 'text-white' : 'text-white/55 hover:text-white/85'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="catalog-filter-thumb"
                      transition={spring}
                      className="absolute inset-0 rounded-[9px] apple-segmented-thumb"
                    />
                  )}
                  <span className="relative z-10">{label}</span>
                </button>
              );
            })}
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Kategori filtresi"
            className="ml-auto apple-input rounded-xl px-3 py-1.5 text-[11px] cursor-pointer"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* §12 Scroll edge fade mask instead of hard divider */}
      <div className="flex-1 overflow-y-auto scroll-fade-y px-4 py-2 space-y-1.5">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-white/45">Eşleşen uygulama bulunamadı.</div>
        ) : (
          filtered.map((app) => (
            <div
              key={app.bundle_id}
              className="apple-row rounded-xl p-2.5 flex items-center gap-3 group"
            >
              <img
                src={iconUrl(udid, app.bundle_id, transport)}
                alt={app.display_name}
                className="w-9 h-9 rounded-[10px] object-cover bg-white/5 ios-icon-shadow shrink-0"
                loading="lazy"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[12.5px] font-medium text-white truncate">{app.display_name}</span>
                  {locationBadge(app)}
                </div>
                <div className="flex items-center gap-1.5 text-[10.5px] text-white/42 truncate mt-0.5">
                  <span className="text-white/62">{app.category}</span>
                  <span>·</span>
                  <span className="truncate">{app.bundle_id}</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeFolderOpen && (
                  <button
                    type="button"
                    onClick={() => onAddAppToOpenFolder(app)}
                    title="Açık klasöre ekle"
                    className="w-8 h-8 rounded-lg apple-btn-blue flex items-center justify-center"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onAddAppToPage(app)}
                  title="Aktif sayfaya ekle"
                  className="w-8 h-8 rounded-lg apple-btn flex items-center justify-center"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Suggested Folders Footer */}
      {analysis && analysis.suggested_folders.length > 0 && (
        <div className="px-5 py-3 border-t border-white/[0.06] bg-black/15">
          <div className="type-caption text-[10.5px] text-white/48 mb-1.5">
            Önerilen Klasörler ({analysis.suggested_folders.length})
          </div>
          <div className="flex gap-1.5 flex-wrap">
            {analysis.suggested_folders.slice(0, 8).map((sf) => (
              <span
                key={sf.name}
                className="type-caption text-[10.5px] px-2.5 py-0.5 rounded-lg bg-white/[0.06] text-white/80 tabular-nums"
              >
                {sf.name} <span className="text-white/45">({sf.app_count})</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

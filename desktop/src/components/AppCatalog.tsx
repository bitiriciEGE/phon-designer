import React, { useMemo, useState } from 'react';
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
      return <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">App Library</span>;
    }
    if (app.location.zone === 'dock') {
      return <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/20">Dock</span>;
    }
    if (app.location.zone === 'folder') {
      return (
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/20 truncate max-w-[90px]">
          {app.location.folder_name}
        </span>
      );
    }
    return (
      <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/20">
        Sayfa {(app.location.page_index ?? 0) + 1}
      </span>
    );
  };

  return (
    <div className="flex flex-col h-full bg-zinc-950/60 border border-zinc-800/80 rounded-2xl overflow-hidden">
      {/* Header & Summary */}
      <div className="p-4 border-b border-zinc-800/80 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Uygulama Kataloğu & Analiz</h2>
            <p className="text-[11px] text-zinc-400">
              {analysis
                ? `${analysis.summary.total_user_apps} kullanıcı app · ${analysis.summary.on_homescreen} ana ekranda · ${analysis.summary.in_app_library} App Library`
                : `${apps.length} uygulama`}
            </p>
          </div>
          <button
            type="button"
            onClick={onAutoOrganizePreview}
            disabled={busy || !analysis?.suggested_folders.length}
            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-500 hover:from-sky-400 hover:to-indigo-400 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg shadow-sky-500/20 transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Otomatik Kategorile
          </button>
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Uygulama adı veya bundle ID ara..."
            className="w-full bg-zinc-900 border border-zinc-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-sky-500/60"
          />
        </div>

        {/* Filter Chips */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              ['all', 'Tümü'],
              ['homescreen', 'Ana Ekranda'],
              ['loose', 'Klasörsüz'],
              ['library', 'App Library'],
            ] as [FilterMode, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                filter === key
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
              }`}
            >
              {label}
            </button>
          ))}
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="ml-auto bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-[11px] text-zinc-300 outline-none"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* App List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-500">Eşleşen uygulama bulunamadı.</div>
        ) : (
          filtered.map((app) => (
            <div
              key={app.bundle_id}
              className="flex items-center gap-3 p-2 rounded-xl bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800/60 transition group"
            >
              <img
                src={iconUrl(udid, app.bundle_id, transport)}
                alt={app.display_name}
                className="w-9 h-9 rounded-[9px] object-cover bg-zinc-800 shrink-0"
                loading="lazy"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-zinc-100 truncate">{app.display_name}</span>
                  {locationBadge(app)}
                </div>
                <div className="flex items-center gap-2 text-[10px] text-zinc-500 truncate">
                  <span className="text-zinc-400">{app.category}</span>
                  <span>·</span>
                  <span className="truncate">{app.bundle_id}</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {activeFolderOpen && (
                  <button
                    type="button"
                    onClick={() => onAddAppToOpenFolder(app)}
                    title="Açık klasöre ekle"
                    className="p-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 hover:bg-indigo-500 hover:text-white transition"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onAddAppToPage(app)}
                  title="Aktif sayfaya ekle"
                  className="p-1.5 rounded-lg bg-zinc-800 hover:bg-sky-500 text-zinc-300 hover:text-zinc-950 transition"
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
        <div className="p-3 border-t border-zinc-800/80 bg-zinc-900/40">
          <div className="text-[10.5px] font-medium text-zinc-400 mb-2">
            Önerilen Klasörler ({analysis.suggested_folders.length})
          </div>
          <div className="flex gap-1.5 flex-wrap">
            {analysis.suggested_folders.slice(0, 7).map((sf) => (
              <span
                key={sf.name}
                className="text-[10.5px] px-2 py-0.5 rounded-full bg-zinc-800 border border-zinc-700/70 text-zinc-300"
              >
                {sf.name} <span className="text-zinc-500">({sf.app_count})</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

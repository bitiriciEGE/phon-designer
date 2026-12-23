import React, { useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ChevronLeft,
  ChevronRight,
  FolderPlus,
  Layers,
  Plus,
  Trash2,
  Wifi,
  X,
  Battery,
  Signal,
} from 'lucide-react';
import { iconUrl, wallpaperUrl } from '../lib/api';
import type { HomeScreenLayout, LayoutItem, TransportMode } from '../lib/types';

interface PhoneMirrorProps {
  udid: string;
  transport: TransportMode;
  layout: HomeScreenLayout;
  activePageIndex: number;
  onChangePage: (idx: number) => void;
  onUpdateLayout: (next: HomeScreenLayout) => void;
  onOpenFolderChange?: (folderId: string | null) => void;
}

function getAppIconSrc(udid: string, item: LayoutItem, transport: TransportMode) {
  if (!item.bundle_id) return '';
  return iconUrl(udid, item.bundle_id, transport);
}

interface SortableTileProps {
  item: LayoutItem;
  udid: string;
  transport: TransportMode;
  inDock?: boolean;
  onOpenFolder: (folder: LayoutItem) => void;
  onRemoveFromPage?: (itemId: string) => void;
}

function TileVisual({
  item,
  udid,
  transport,
  inDock,
}: {
  item: LayoutItem;
  udid: string;
  transport: TransportMode;
  inDock?: boolean;
}) {
  if (item.type === 'folder') {
    const previewApps = (item.folder_pages || []).flat().slice(0, 9);
    return (
      <div className="flex flex-col items-center gap-1 select-none w-full">
        <div className="w-14 h-14 rounded-[14px] ios-glass p-1.5 grid grid-cols-3 grid-rows-3 gap-0.5 ios-icon-shadow">
          {previewApps.map((sub) => (
            <div key={sub.id} className="w-full h-full rounded-[3px] overflow-hidden bg-white/10">
              {sub.bundle_id && (
                <img
                  src={iconUrl(udid, sub.bundle_id, transport)}
                  alt={sub.display_name}
                  className="w-full h-full object-cover"
                  draggable={false}
                />
              )}
            </div>
          ))}
        </div>
        {!inDock && (
          <span className="text-[10.5px] leading-tight text-white/95 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] truncate w-full text-center font-medium">
            {item.display_name}
          </span>
        )}
      </div>
    );
  }

  if (item.type === 'widget') {
    return (
      <div className="flex flex-col items-center gap-1 select-none w-full">
        <div className="w-14 h-14 rounded-[14px] bg-gradient-to-br from-indigo-500/40 to-sky-500/30 border border-white/25 backdrop-blur-md flex flex-col items-center justify-center ios-icon-shadow px-1">
          <Layers className="w-5 h-5 text-sky-200 mb-0.5" />
          <span className="text-[8px] text-white/80 uppercase tracking-wider">{item.grid_size || 'W'}</span>
        </div>
        {!inDock && (
          <span className="text-[10.5px] leading-tight text-white/90 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] truncate w-full text-center">
            {item.display_name}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1 select-none w-full">
      <div className="w-14 h-14 rounded-[14px] overflow-hidden bg-zinc-800/70 ios-icon-shadow relative">
        {item.bundle_id ? (
          <img
            src={getAppIconSrc(udid, item, transport)}
            alt={item.display_name}
            className="w-full h-full object-cover"
            draggable={false}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-white/70">
            {item.display_name.slice(0, 2)}
          </div>
        )}
      </div>
      {!inDock && (
        <span className="text-[10.5px] leading-tight text-white/95 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] truncate w-full text-center font-medium">
          {item.display_name}
        </span>
      )}
    </div>
  );
}

function SortableTile({ item, udid, transport, inDock, onOpenFolder, onRemoveFromPage }: SortableTileProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.3 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className="group relative flex flex-col items-center cursor-grab active:cursor-grabbing touch-none"
      onClick={(e) => {
        if (item.type === 'folder') {
          e.stopPropagation();
          onOpenFolder(item);
        }
      }}
    >
      <TileVisual item={item} udid={udid} transport={transport} inDock={inDock} />
      {onRemoveFromPage && item.type === 'app' && (
        <button
          type="button"
          title="App Library'ye kaldır"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onRemoveFromPage(item.id);
          }}
          className="absolute -top-1.5 -right-0.5 w-4.5 h-4.5 rounded-full bg-zinc-900/90 border border-white/25 text-zinc-200 hover:bg-rose-500 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
        >
          <X className="w-2.5 h-2.5" />
        </button>
      )}
    </div>
  );
}

export const PhoneMirror: React.FC<PhoneMirrorProps> = ({
  udid,
  transport,
  layout,
  activePageIndex,
  onChangePage,
  onUpdateLayout,
  onOpenFolderChange,
}) => {
  const [wpFailed, setWpFailed] = useState(false);
  const [activeDragItem, setActiveDragItem] = useState<LayoutItem | null>(null);
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const safePageIdx = Math.min(Math.max(0, activePageIndex), Math.max(0, layout.pages.length - 1));
  const currentPage = layout.pages[safePageIdx] || { index: 0, items: [] };

  const openFolder = useMemo(() => {
    if (!openFolderId) return null;
    for (const pg of layout.pages) {
      const found = pg.items.find((it) => it.id === openFolderId && it.type === 'folder');
      if (found) return found;
    }
    return null;
  }, [layout.pages, openFolderId]);

  const setFolderOpen = (folder: LayoutItem | null) => {
    setOpenFolderId(folder ? folder.id : null);
    setEditingFolderName(folder ? folder.display_name : '');
    onOpenFolderChange?.(folder ? folder.id : null);
  };

  const wpSrc = useMemo(() => {
    setWpFailed(false);
    return wallpaperUrl(udid, transport);
  }, [udid, transport]);

  const findItem = (id: string): LayoutItem | null => {
    for (const d of layout.dock) if (d.id === id) return d;
    for (const pg of layout.pages) {
      for (const it of pg.items) if (it.id === id) return it;
    }
    return null;
  };

  const handleDragStart = (event: DragStartEvent) => {
    const it = findItem(String(event.active.id));
    setActiveDragItem(it);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragItem(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const activeId = String(active.id);
    const overId = String(over.id);

    const dockIds = layout.dock.map((x) => x.id);
    const pageIds = currentPage.items.map((x) => x.id);

    const activeInDock = dockIds.includes(activeId);
    const overInDock = dockIds.includes(overId);
    const activeInPage = pageIds.includes(activeId);
    const overInPage = pageIds.includes(overId);

    const nextLayout: HomeScreenLayout = structuredClone(layout);
    const nextPage = nextLayout.pages[safePageIdx];

    if (activeInDock && overInDock) {
      const oldIdx = dockIds.indexOf(activeId);
      const newIdx = dockIds.indexOf(overId);
      nextLayout.dock = arrayMove(nextLayout.dock, oldIdx, newIdx);
      onUpdateLayout(nextLayout);
      return;
    }

    if (activeInPage && overInPage) {
      const oldIdx = pageIds.indexOf(activeId);
      const newIdx = pageIds.indexOf(overId);
      const activeItem = nextPage.items[oldIdx];
      const overItem = nextPage.items[newIdx];

      // Dropping an app directly onto a folder puts it INSIDE that folder!
      if (activeItem.type === 'app' && overItem.type === 'folder') {
        const moved = nextPage.items.splice(oldIdx, 1)[0];
        const targetFolder = nextPage.items.find((x) => x.id === overId);
        if (targetFolder) {
          if (!targetFolder.folder_pages.length) targetFolder.folder_pages = [[]];
          targetFolder.folder_pages[0].push(moved);
        }
        onUpdateLayout(nextLayout);
        return;
      }

      nextPage.items = arrayMove(nextPage.items, oldIdx, newIdx);
      onUpdateLayout(nextLayout);
      return;
    }

    // Move between page and dock
    if (activeInPage && overInDock) {
      const item = nextPage.items.find((x) => x.id === activeId);
      if (!item || item.type !== 'app') return;
      if (nextLayout.dock.length >= layout.metrics.dock_max_count) {
        // Swap with target dock icon
        const dIdx = dockIds.indexOf(overId);
        const pIdx = pageIds.indexOf(activeId);
        const dockItem = nextLayout.dock[dIdx];
        nextLayout.dock[dIdx] = item;
        nextPage.items[pIdx] = dockItem;
      } else {
        nextPage.items = nextPage.items.filter((x) => x.id !== activeId);
        const dIdx = dockIds.indexOf(overId);
        nextLayout.dock.splice(dIdx, 0, item);
      }
      onUpdateLayout(nextLayout);
      return;
    }

    if (activeInDock && overInPage) {
      const item = nextLayout.dock.find((x) => x.id === activeId);
      if (!item) return;
      const pIdx = pageIds.indexOf(overId);
      const overItem = nextPage.items[pIdx];
      if (overItem?.type === 'folder') {
        nextLayout.dock = nextLayout.dock.filter((x) => x.id !== activeId);
        if (!overItem.folder_pages.length) overItem.folder_pages = [[]];
        overItem.folder_pages[0].push(item);
      } else {
        nextLayout.dock = nextLayout.dock.filter((x) => x.id !== activeId);
        nextPage.items.splice(pIdx, 0, item);
      }
      onUpdateLayout(nextLayout);
    }
  };

  const handleRemoveItem = (zone: 'dock' | 'page', itemId: string) => {
    const nextLayout: HomeScreenLayout = structuredClone(layout);
    if (zone === 'dock') {
      nextLayout.dock = nextLayout.dock.filter((x) => x.id !== itemId);
    } else {
      nextLayout.pages[safePageIdx].items = nextLayout.pages[safePageIdx].items.filter(
        (x) => x.id !== itemId
      );
    }
    onUpdateLayout(nextLayout);
  };

  const handleAddPage = () => {
    const nextLayout: HomeScreenLayout = structuredClone(layout);
    const newIndex = nextLayout.pages.length;
    nextLayout.pages.push({ index: newIndex, items: [] });
    onUpdateLayout(nextLayout);
    onChangePage(newIndex);
  };

  const handleCreateFolder = () => {
    const name = newFolderName.trim();
    if (!name) return;
    const nextLayout: HomeScreenLayout = structuredClone(layout);
    const folderId = `new-folder-${Date.now()}`;
    nextLayout.pages[safePageIdx].items.push({
      id: folderId,
      type: 'folder',
      display_name: name,
      folder_pages: [[]],
    });
    onUpdateLayout(nextLayout);
    setNewFolderName('');
    setShowNewFolder(false);
    setFolderOpen({
      id: folderId,
      type: 'folder',
      display_name: name,
      folder_pages: [[]],
    });
  };

  const handleRenameOpenFolder = (name: string) => {
    setEditingFolderName(name);
    if (!openFolderId) return;
    const nextLayout: HomeScreenLayout = structuredClone(layout);
    for (const pg of nextLayout.pages) {
      const f = pg.items.find((x) => x.id === openFolderId && x.type === 'folder');
      if (f) {
        f.display_name = name;
        break;
      }
    }
    onUpdateLayout(nextLayout);
  };

  const handleRemoveFromFolder = (appId: string) => {
    if (!openFolderId) return;
    const nextLayout: HomeScreenLayout = structuredClone(layout);
    let removed: LayoutItem | null = null;
    for (const pg of nextLayout.pages) {
      const f = pg.items.find((x) => x.id === openFolderId && x.type === 'folder');
      if (f) {
        f.folder_pages = f.folder_pages.map((fp) =>
          fp.filter((it) => {
            if (it.id === appId) {
              removed = it;
              return false;
            }
            return true;
          })
        );
        if (removed) pg.items.push(removed);
        break;
      }
    }
    onUpdateLayout(nextLayout);
  };

  const handleDeleteOpenFolder = () => {
    if (!openFolderId) return;
    const nextLayout: HomeScreenLayout = structuredClone(layout);
    for (const pg of nextLayout.pages) {
      const idx = pg.items.findIndex((x) => x.id === openFolderId && x.type === 'folder');
      if (idx >= 0) {
        const [folder] = pg.items.splice(idx, 1);
        const children = (folder.folder_pages || []).flat();
        pg.items.splice(idx, 0, ...children);
        break;
      }
    }
    onUpdateLayout(nextLayout);
    setFolderOpen(null);
  };

  const timeStr = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="flex flex-col items-center justify-center gap-3">
      {/* Page Action Bar */}
      <div className="flex items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => onChangePage(Math.max(0, safePageIdx - 1))}
          disabled={safePageIdx === 0}
          className="px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-35 transition flex items-center gap-1"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Önceki
        </button>
        <span className="px-3 py-1.5 rounded-lg bg-zinc-900/70 border border-zinc-800 text-zinc-200 font-medium">
          Sayfa {safePageIdx + 1} / {layout.pages.length}
        </span>
        <button
          type="button"
          onClick={() => onChangePage(Math.min(layout.pages.length - 1, safePageIdx + 1))}
          disabled={safePageIdx >= layout.pages.length - 1}
          className="px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-35 transition flex items-center gap-1"
        >
          Sonraki
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleAddPage}
          className="px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 transition flex items-center gap-1"
          title="Yeni boş sayfa ekle"
        >
          <Plus className="w-3.5 h-3.5" />
          Sayfa
        </button>
        <button
          type="button"
          onClick={() => setShowNewFolder((v) => !v)}
          className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-300 hover:bg-sky-500/25 transition flex items-center gap-1"
        >
          <FolderPlus className="w-3.5 h-3.5" />
          Klasör
        </button>
      </div>

      {showNewFolder && (
        <div className="flex items-center gap-2 bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2">
          <input
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
            placeholder="Klasör adı (ör. Finans, AI...)"
            className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-100 outline-none focus:border-sky-500 w-48"
            autoFocus
          />
          <button
            type="button"
            onClick={handleCreateFolder}
            className="px-3 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 text-xs font-semibold transition"
          >
            Oluştur
          </button>
          <button
            type="button"
            onClick={() => setShowNewFolder(false)}
            className="p-1 text-zinc-400 hover:text-zinc-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* iPhone 16 Pro Realistic Frame */}
      <div
        className="relative rounded-[52px] p-[11px] bg-gradient-to-b from-zinc-600 via-zinc-800 to-zinc-700 shadow-[0_25px_70px_rgba(0,0,0,0.75)]"
        style={{ width: 358, height: 734 }}
      >
        {/* Screen */}
        <div className="relative w-full h-full rounded-[42px] overflow-hidden bg-gradient-to-b from-slate-900 via-indigo-950 to-slate-950 flex flex-col">
          {/* Wallpaper */}
          {!wpFailed && (
            <img
              src={wpSrc}
              alt="iPhone Wallpaper"
              onError={() => setWpFailed(true)}
              className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
            />
          )}
          <div className="absolute inset-0 bg-black/15 pointer-events-none" />

          {/* Status Bar + Dynamic Island */}
          <div className="relative z-10 flex items-center justify-between px-6 pt-3 pb-2 text-white text-[12px] font-semibold">
            <span className="w-12">{timeStr}</span>
            <div className="w-[96px] h-[27px] bg-black rounded-full shadow-inner flex items-center justify-end pr-2.5">
              <div className="w-2.5 h-2.5 rounded-full bg-zinc-900 border border-zinc-700/60" />
            </div>
            <div className="w-12 flex items-center justify-end gap-1">
              <Signal className="w-3.5 h-3.5" />
              <Wifi className="w-3.5 h-3.5" />
              <Battery className="w-4 h-4" />
            </div>
          </div>

          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            {/* App Grid */}
            <div className="relative z-10 flex-1 px-4 pt-4 pb-2 overflow-y-auto">
              <SortableContext items={currentPage.items.map((x) => x.id)} strategy={rectSortingStrategy}>
                {currentPage.items.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6">
                    <div className="rounded-2xl ios-glass px-4 py-3 text-xs text-white/90">
                      Bu sayfa boş. Sağdaki listeden uygulama ekleyebilir veya yeni klasör oluşturabilirsiniz.
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-4 gap-x-2 gap-y-4">
                    {currentPage.items.map((item) => (
                      <SortableTile
                        key={item.id}
                        item={item}
                        udid={udid}
                        transport={transport}
                        onOpenFolder={setFolderOpen}
                        onRemoveFromPage={(id) => handleRemoveItem('page', id)}
                      />
                    ))}
                  </div>
                )}
              </SortableContext>
            </div>

            {/* Page Dots */}
            <div className="relative z-10 flex items-center justify-center gap-1.5 py-2">
              {layout.pages.map((pg, idx) => (
                <button
                  key={pg.index}
                  type="button"
                  onClick={() => onChangePage(idx)}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === safePageIdx ? 'w-3.5 bg-white' : 'w-1.5 bg-white/40 hover:bg-white/65'
                  }`}
                />
              ))}
            </div>

            {/* Dock */}
            <div className="relative z-10 mx-3 mb-3 rounded-[28px] ios-glass px-3 py-2.5">
              <SortableContext items={layout.dock.map((x) => x.id)} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-4 gap-2 min-h-[56px]">
                  {layout.dock.map((item) => (
                    <SortableTile
                      key={item.id}
                      item={item}
                      udid={udid}
                      transport={transport}
                      inDock
                      onOpenFolder={setFolderOpen}
                      onRemoveFromPage={(id) => handleRemoveItem('dock', id)}
                    />
                  ))}
                </div>
              </SortableContext>
            </div>

            <DragOverlay>
              {activeDragItem && (
                <div className="scale-110 opacity-95 pointer-events-none w-[72px]">
                  <TileVisual item={activeDragItem} udid={udid} transport={transport} />
                </div>
              )}
            </DragOverlay>
          </DndContext>

          {/* Folder Overlay Modal */}
          {openFolder && (
            <div
              className="absolute inset-0 z-30 bg-black/45 backdrop-blur-xl flex flex-col items-center justify-center p-5"
              onClick={() => setFolderOpen(null)}
            >
              <div
                className="w-full rounded-[32px] ios-folder-glass p-4 flex flex-col gap-3 shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-2">
                  <input
                    value={editingFolderName}
                    onChange={(e) => handleRenameOpenFolder(e.target.value)}
                    className="flex-1 bg-transparent text-white text-center text-base font-semibold outline-none border-b border-transparent focus:border-white/30 pb-0.5"
                    aria-label="Klasör adı"
                  />
                  <button
                    type="button"
                    onClick={handleDeleteOpenFolder}
                    title="Klasörü dağıt (uygulamalar sayfaya çıkar)"
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-500/80 text-white transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setFolderOpen(null)}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-3 min-h-[150px] content-start">
                  {(openFolder.folder_pages || []).flat().length === 0 ? (
                    <div className="col-span-3 py-10 text-center text-xs text-white/65">
                      Klasör boş. Sağ paneldeki uygulamaların + düğmesiyle bu klasöre ekleyebilir veya bir ikonu klasörün üstüne sürükleyebilirsiniz.
                    </div>
                  ) : (
                    (openFolder.folder_pages || []).flat().map((child) => (
                      <div key={child.id} className="group relative flex flex-col items-center gap-1">
                        <div className="w-14 h-14 rounded-[14px] overflow-hidden bg-zinc-800/70 ios-icon-shadow">
                          {child.bundle_id && (
                            <img
                              src={iconUrl(udid, child.bundle_id, transport)}
                              alt={child.display_name}
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        <span className="text-[10.5px] text-white/90 truncate w-full text-center">
                          {child.display_name}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveFromFolder(child.id)}
                          title="Klasörden çıkar"
                          className="absolute -top-1 right-1 w-4.5 h-4.5 rounded-full bg-zinc-900/90 border border-white/25 text-white hover:bg-rose-500 opacity-0 group-hover:opacity-100 transition flex items-center justify-center"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <p className="text-[11px] text-zinc-500 text-center max-w-sm">
        İkonları sürükleyerek sıralayın veya bir uygulamanın üzerine değil doğrudan bir <strong className="text-zinc-300">klasörün üzerine</strong> bırakarak içine taşıyın.
      </p>
    </div>
  );
};

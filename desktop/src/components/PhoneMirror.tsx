import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion } from 'motion/react';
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
  Battery,
  ChevronLeft,
  ChevronRight,
  FolderPlus,
  Layers,
  Plus,
  Signal,
  Trash2,
  Wifi,
  X,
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

// Apple WWDC 2018 exact momentum projection & rubber-banding (SKILL.md §6 & §9)
function appleProject(initialVelocityPxPerSec: number, decelerationRate = 0.992): number {
  return ((initialVelocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
}

function appleRubberband(overshoot: number, dimension: number, constant = 0.55): number {
  if (dimension <= 0) return 0;
  const sign = overshoot < 0 ? -1 : 1;
  const abs = Math.abs(overshoot);
  return sign * ((abs * dimension * constant) / (dimension + constant * abs));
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
  onOpenFolder: (folder: LayoutItem, triggerRect: DOMRect | null) => void;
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
        <div className="w-[56px] h-[56px] rounded-[14px] ios-folder-tile p-1.5 grid grid-cols-3 grid-rows-3 gap-[3px] transition-transform duration-100 ease-out group-active:scale-[0.94]">
          {previewApps.map((sub) => (
            <div key={sub.id} className="w-full h-full rounded-[3px] overflow-hidden bg-white/15">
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
        <div className="w-[56px] h-[56px] rounded-[14px] ios-folder-tile flex flex-col items-center justify-center px-1 transition-transform duration-100 ease-out group-active:scale-[0.94]">
          <Layers className="w-5 h-5 text-white/95 mb-0.5" />
          <span className="text-[8px] text-white/80 uppercase tracking-wider font-semibold">
            {item.grid_size || 'W'}
          </span>
        </div>
        {!inDock && (
          <span className="text-[10.5px] leading-tight text-white/92 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] truncate w-full text-center font-medium">
            {item.display_name}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1 select-none w-full">
      {/* §1 Instant pointer-down response via group-active:scale-[0.94] */}
      <div className="w-[56px] h-[56px] rounded-[14px] overflow-hidden bg-zinc-800/60 ios-icon-shadow relative transition-transform duration-100 ease-out group-active:scale-[0.94]">
        {item.bundle_id ? (
          <img
            src={getAppIconSrc(udid, item, transport)}
            alt={item.display_name}
            className="w-full h-full object-cover"
            draggable={false}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-white/80">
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
    opacity: isDragging ? 0.25 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      data-tile-root="true"
      className="group relative flex flex-col items-center cursor-grab active:cursor-grabbing touch-none"
      onClick={(e) => {
        if (item.type === 'folder') {
          e.stopPropagation();
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          onOpenFolder(item, rect);
        }
      }}
    >
      <TileVisual item={item} udid={udid} transport={transport} inDock={inDock} />
      {onRemoveFromPage && item.type === 'app' && (
        <button
          type="button"
          title="Ana ekrandan kaldır"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onRemoveFromPage(item.id);
          }}
          className="absolute -top-1.5 -right-0.5 w-5 h-5 rounded-full bg-black/75 border border-white/25 text-white hover:bg-[#ff453a] opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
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
  const prefersReduced = useReducedMotion();
  const [wpFailed, setWpFailed] = useState(false);
  const [activeDragItem, setActiveDragItem] = useState<LayoutItem | null>(null);
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [folderOrigin, setFolderOrigin] = useState<string>('50% 50%');
  const [editingFolderName, setEditingFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const screenRef = useRef<HTMLDivElement | null>(null);
  // 1:1 Horizontal swipe motion value + pointer history for velocity handoff (§2, §5, §6, §9)
  const pageOffsetX = useMotionValue(0);
  const swipeStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lockedAxis: 'x' | 'y' | null;
    history: { x: number; t: number }[];
  } | null>(null);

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

  // §7 Spatial consistency: anchor folder sheet transform-origin to the exact folder tile clicked
  const setFolderOpen = (folder: LayoutItem | null, triggerRect: DOMRect | null = null) => {
    if (folder && triggerRect && screenRef.current) {
      const sRect = screenRef.current.getBoundingClientRect();
      const ox = Math.round(triggerRect.left + triggerRect.width / 2 - sRect.left);
      const oy = Math.round(triggerRect.top + triggerRect.height / 2 - sRect.top);
      setFolderOrigin(`${ox}px ${oy}px`);
    }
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

  // §2, §5, §6, §9: 1:1 Horizontal Page Swipe + Rubber-Banding + Momentum Projection
  const handlePagerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (openFolder || activeDragItem) return;
    // Let @dnd-kit handle drags initiated directly on an icon tile
    if ((e.target as HTMLElement).closest('[data-tile-root="true"]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    swipeStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lockedAxis: null,
      history: [{ x: e.clientX, t: performance.now() }],
    };
  };

  const handlePagerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = swipeStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;

    // §10 Hysteresis (~10px) before committing to horizontal direction
    if (!st.lockedAxis) {
      if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
      st.lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }
    if (st.lockedAxis !== 'x') return;

    const now = performance.now();
    st.history.push({ x: e.clientX, t: now });
    if (st.history.length > 6) st.history.shift();

    const width = screenRef.current?.clientWidth || 336;
    const atFirst = safePageIdx === 0 && dx > 0;
    const atLast = safePageIdx >= layout.pages.length - 1 && dx < 0;

    // §9 Progressive rubber-band resistance at first & last page boundaries
    const effectiveOffset = atFirst || atLast ? appleRubberband(dx, width, 0.45) : dx;
    pageOffsetX.set(effectiveOffset);
  };

  const handlePagerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = swipeStateRef.current;
    swipeStateRef.current = null;
    if (!st || st.pointerId !== e.pointerId || st.lockedAxis !== 'x') {
      if (pageOffsetX.get() !== 0) {
        animate(pageOffsetX, 0, { type: 'spring', bounce: 0, duration: 0.3 });
      }
      return;
    }

    // Compute release velocity (px/s) from recent pointer history (§5)
    const first = st.history[0];
    const last = st.history[st.history.length - 1];
    const dtSec = Math.max(0.008, (last.t - first.t) / 1000);
    const velocity = (last.x - first.x) / dtSec;

    // §6 Momentum projection to decide page turn vs snap back
    const width = screenRef.current?.clientWidth || 336;
    const currentDx = e.clientX - st.startX;
    const projected = currentDx + appleProject(velocity, 0.99);

    let nextIdx = safePageIdx;
    if (projected < -width * 0.32 && safePageIdx < layout.pages.length - 1) {
      nextIdx = safePageIdx + 1;
    } else if (projected > width * 0.32 && safePageIdx > 0) {
      nextIdx = safePageIdx - 1;
    }

    if (nextIdx !== safePageIdx) {
      const dir = nextIdx > safePageIdx ? 1 : -1;
      onChangePage(nextIdx);
      // Enter smoothly from direction of swipe with velocity handoff
      pageOffsetX.set(dir * 52);
      animate(pageOffsetX, 0, {
        type: 'spring',
        bounce: 0.12,
        duration: 0.36,
        velocity: velocity * 0.35,
      });
    } else {
      animate(pageOffsetX, 0, {
        type: 'spring',
        bounce: 0.1,
        duration: 0.34,
        velocity,
      });
    }
  };

  const stepPage = (targetIdx: number) => {
    const clamped = Math.min(Math.max(0, targetIdx), layout.pages.length - 1);
    if (clamped === safePageIdx) return;
    const dir = clamped > safePageIdx ? 1 : -1;
    onChangePage(clamped);
    if (!prefersReduced) {
      pageOffsetX.set(dir * 42);
      animate(pageOffsetX, 0, { type: 'spring', bounce: 0, duration: 0.34 });
    }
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

    if (activeInPage && overInDock) {
      const item = nextPage.items.find((x) => x.id === activeId);
      if (!item || item.type !== 'app') return;
      if (nextLayout.dock.length >= layout.metrics.dock_max_count) {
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
    stepPage(newIndex);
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
    setFolderOrigin('50% 45%');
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
      {/* Contextual Page & Folder Toolbar — grouped right next to the phone it controls (§16) */}
      <div className="apple-toolbar rounded-xl p-1 flex items-center gap-1 text-[11.5px]">
        <button
          type="button"
          onClick={() => stepPage(safePageIdx - 1)}
          disabled={safePageIdx === 0}
          className="px-2 py-1 rounded-lg text-white/75 hover:text-white hover:bg-white/10 active:scale-95 disabled:opacity-30 transition flex items-center gap-0.5"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Önceki
        </button>
        <span className="px-2.5 py-1 rounded-lg bg-white/[0.07] text-white/90 font-medium tabular-nums">
          {safePageIdx + 1} / {layout.pages.length}
        </span>
        <button
          type="button"
          onClick={() => stepPage(safePageIdx + 1)}
          disabled={safePageIdx >= layout.pages.length - 1}
          className="px-2 py-1 rounded-lg text-white/75 hover:text-white hover:bg-white/10 active:scale-95 disabled:opacity-30 transition flex items-center gap-0.5"
        >
          Sonraki
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-white/12 mx-0.5" />
        <button
          type="button"
          onClick={handleAddPage}
          className="px-2.5 py-1 rounded-lg text-white/80 hover:text-white hover:bg-white/10 active:scale-95 transition flex items-center gap-1"
          title="Yeni sayfa ekle"
        >
          <Plus className="w-3.5 h-3.5" />
          Sayfa
        </button>
        <button
          type="button"
          onClick={() => setShowNewFolder((v) => !v)}
          className="apple-btn-blue rounded-lg px-2.5 py-1 text-[11.5px] font-medium flex items-center gap-1"
        >
          <FolderPlus className="w-3.5 h-3.5" />
          Yeni Klasör
        </button>
      </div>

      <AnimatePresence>
        {showNewFolder && (
          <motion.div
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.96 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.26 }}
            className="apple-toolbar rounded-xl px-2.5 py-1.5 flex items-center gap-2"
          >
            <input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
              placeholder="Klasör adı (ör. Finans, AI…)"
              className="apple-input rounded-lg px-2.5 py-1 text-xs w-44"
              autoFocus
            />
            <button
              type="button"
              onClick={handleCreateFolder}
              className="apple-btn-blue rounded-lg px-3 py-1 text-xs font-medium"
            >
              Oluştur
            </button>
            <button
              type="button"
              onClick={() => setShowNewFolder(false)}
              className="w-6 h-6 rounded-lg hover:bg-white/10 flex items-center justify-center text-white/65"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* iPhone 16 Pro Titanium Bezel */}
      <div
        className="relative rounded-[52px] p-[10px] iphone-titanium-bezel"
        style={{ width: 354, height: 722 }}
      >
        <div
          ref={screenRef}
          onPointerDown={handlePagerPointerDown}
          onPointerMove={handlePagerPointerMove}
          onPointerUp={handlePagerPointerUp}
          onPointerCancel={handlePagerPointerUp}
          className="relative w-full h-full rounded-[42px] overflow-hidden bg-[#0c0f1a] flex flex-col ring-1 ring-black/70 select-none"
        >
          {/* Wallpaper */}
          {!wpFailed && (
            <img
              src={wpSrc}
              alt="iPhone Wallpaper"
              onError={() => setWpFailed(true)}
              className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-black/15 via-transparent to-black/22 pointer-events-none" />

          {/* Status Bar + Dynamic Island */}
          <div className="relative z-10 flex items-center justify-between px-6 pt-3 pb-2 text-white text-[12px] font-semibold tabular-nums">
            <span className="w-12 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">{timeStr}</span>
            <div className="w-[94px] h-[26px] bg-black rounded-full shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.1)] flex items-center justify-end pr-2.5">
              <div className="w-2.5 h-2.5 rounded-full bg-[#11131c] border border-white/15" />
            </div>
            <div className="w-12 flex items-center justify-end gap-1 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">
              <Signal className="w-3.5 h-3.5" />
              <Wifi className="w-3.5 h-3.5" />
              <Battery className="w-4 h-4" />
            </div>
          </div>

          {/* §12 Dim to focus: scale down & push back underlying Home Screen when Folder is open */}
          <motion.div
            animate={
              openFolder
                ? { scale: prefersReduced ? 1 : 0.935, opacity: 0.45 }
                : { scale: 1, opacity: 1 }
            }
            transition={{ type: 'spring', bounce: 0, duration: 0.34 }}
            className="relative z-10 flex-1 flex flex-col min-h-0"
          >
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              {/* 1:1 Gesture-Tracked App Grid */}
              <motion.div
                style={{ x: pageOffsetX }}
                className="flex-1 px-4 pt-4 pb-2 overflow-y-auto"
              >
                <SortableContext items={currentPage.items.map((x) => x.id)} strategy={rectSortingStrategy}>
                  {currentPage.items.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center px-6">
                      <div className="rounded-2xl ios-folder-tile px-4 py-3.5 text-xs text-white/95 leading-relaxed">
                        Bu sayfa boş. Sağdaki katalogdan uygulama ekleyin veya yeni klasör oluşturun.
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
              </motion.div>

              {/* Spring Page Dots */}
              <div className="flex justify-center py-2">
                <div className="px-2.5 py-1.5 rounded-full bg-black/25 backdrop-blur-md flex items-center gap-1.5">
                  {layout.pages.map((pg, idx) => (
                    <button
                      key={pg.index}
                      type="button"
                      onClick={() => stepPage(idx)}
                      aria-label={`Sayfa ${idx + 1}`}
                      className={`h-1.5 rounded-full transition-all duration-200 ${
                        idx === safePageIdx ? 'w-4 bg-white' : 'w-1.5 bg-white/45 hover:bg-white/75'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Translucent SpringBoard Dock */}
              <div className="mx-3 mb-3 rounded-[28px] ios-springboard-dock px-3 py-2.5">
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
          </motion.div>

          {/* §7 & §12 Origin-Anchored Spring Folder Sheet — emerges from & returns to its folder tile */}
          <AnimatePresence>
            {openFolder && (
              <motion.div
                key={openFolder.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="absolute inset-0 z-30 bg-black/42 backdrop-blur-xl flex flex-col items-center justify-center p-5"
                onClick={() => setFolderOpen(null)}
              >
                <motion.div
                  style={{ transformOrigin: folderOrigin }}
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.26 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.26 }}
                  transition={
                    prefersReduced
                      ? { duration: 0.15 }
                      : { type: 'spring', bounce: 0.12, duration: 0.34 }
                  }
                  className="w-full rounded-[32px] ios-folder-sheet p-4.5 flex flex-col gap-3.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-2">
                    <input
                      value={editingFolderName}
                      onChange={(e) => handleRenameOpenFolder(e.target.value)}
                      className="flex-1 bg-transparent text-white text-center text-[15px] type-title outline-none border-b border-transparent focus:border-white/35 pb-0.5"
                      aria-label="Klasör adı"
                    />
                    <button
                      type="button"
                      onClick={handleDeleteOpenFolder}
                      title="Klasörü dağıt"
                      className="w-7 h-7 rounded-full apple-btn hover:bg-[#ff453a] text-white flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFolderOpen(null)}
                      className="w-7 h-7 rounded-full apple-btn text-white flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-3.5 min-h-[156px] content-start">
                    {(openFolder.folder_pages || []).flat().length === 0 ? (
                      <div className="col-span-3 py-10 text-center text-xs text-white/70 leading-relaxed">
                        Klasör boş. Sağ katalogdaki + düğmesiyle buraya uygulama ekleyebilirsiniz.
                      </div>
                    ) : (
                      (openFolder.folder_pages || []).flat().map((child) => (
                        <div key={child.id} className="group relative flex flex-col items-center gap-1">
                          <div className="w-[56px] h-[56px] rounded-[14px] overflow-hidden bg-zinc-800/60 ios-icon-shadow transition-transform duration-100 active:scale-[0.94]">
                            {child.bundle_id && (
                              <img
                                src={iconUrl(udid, child.bundle_id, transport)}
                                alt={child.display_name}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                          <span className="text-[10.5px] text-white/95 truncate w-full text-center font-medium">
                            {child.display_name}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveFromFolder(child.id)}
                            title="Klasörden çıkar"
                            className="absolute -top-1 right-1 w-5 h-5 rounded-full bg-black/75 border border-white/25 text-white hover:bg-[#ff453a] opacity-0 group-hover:opacity-100 transition flex items-center justify-center"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <p className="type-caption text-white/45 text-center max-w-xs">
        Sayfalar arasında boş alanı sağa/sola kaydırın; ikonları sürükleyip klasör üstüne bırakın.
      </p>
    </div>
  );
};

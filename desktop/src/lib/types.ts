export type TransportMode = 'auto' | 'usb' | 'wifi';
export type LayoutItemType = 'app' | 'folder' | 'widget' | 'webclip' | 'unknown';

export interface DeviceInfo {
  udid: string;
  name: string;
  model: string;
  ios_version: string;
  build_version?: string | null;
  transports: string[];
  active_transport?: string | null;
  wifi_enabled?: boolean | null;
  is_mock: boolean;
  error?: string | null;
}

export interface IconMetrics {
  columns: number;
  rows: number;
  dock_max_count: number;
  folder_columns: number;
  folder_rows: number;
  folder_max_pages: number;
  max_pages: number;
  screen_width: number;
  screen_height: number;
  icon_width: number;
  icon_height: number;
}

export interface AppLocation {
  zone: 'dock' | 'page' | 'folder' | 'app_library';
  page_index?: number | null;
  folder_id?: string | null;
  folder_name?: string | null;
  folder_page?: number | null;
  position?: number | null;
}

export interface AppInfo {
  bundle_id: string;
  display_name: string;
  version?: string | null;
  app_type: 'User' | 'System';
  category: string;
  location?: AppLocation | null;
}

export interface LayoutItem {
  id: string;
  type: LayoutItemType;
  bundle_id?: string | null;
  display_name: string;
  category?: string | null;
  folder_pages: LayoutItem[][];
  grid_size?: string | null;
  widget_kind?: string | null;
  raw_ref_id?: string | null;
}

export interface LayoutPage {
  index: number;
  items: LayoutItem[];
}

export interface HomeScreenLayout {
  udid: string;
  device_name: string;
  ios_version: string;
  metrics: IconMetrics;
  dock: LayoutItem[];
  pages: LayoutPage[];
  stats: Record<string, any>;
}

export interface LayoutDiff {
  moved_apps: any[];
  added_to_homescreen: { bundle_id: string; display_name: string; to: string }[];
  removed_from_homescreen: { bundle_id: string; display_name: string; from: string }[];
  created_folders: string[];
  modified_folders: string[];
  removed_folders: string[];
  page_count_before: number;
  page_count_after: number;
  dock_changed: boolean;
  warnings: string[];
  summary: string;
}

export interface BackupRecord {
  id: string;
  udid: string;
  device_name?: string | null;
  ios_version?: string | null;
  created_at: string;
  source: 'manual' | 'mcp' | 'probe' | 'restore';
  reason: string;
  path: string;
  dock_count: number;
  page_count: number;
  folder_count: number;
  app_count: number;
}

export interface AnalysisReport {
  summary: {
    total_user_apps: number;
    total_apps_with_system: number;
    on_homescreen: number;
    in_app_library: number;
    loose_on_pages: number;
    existing_folder_count: number;
    page_count: number;
    dock_count: number;
  };
  existing_folders: { name: string; page_index: number; app_count: number; bundle_ids: string[] }[];
  loose_apps: { bundle_id: string; display_name: string; category: string; page_index: number }[];
  app_library_apps: { bundle_id: string; display_name: string; category: string }[];
  by_category: Record<string, { bundle_id: string; display_name: string; category: string }[]>;
  suggested_folders: { name: string; app_count: number; bundle_ids: string[]; apps: string[] }[];
}

export interface VideoMirrorStatus {
  installed: boolean;
  binary_path?: string | null;
  expected_dir: string;
  running: boolean;
  server_name: string;
  pid?: number | null;
  logs: string[];
  setup_guide: string[];
  note: string;
  error?: string;
}

export interface McpConfigData {
  server_name: string;
  python_executable: string;
  mcp_json: Record<string, any>;
  codex_toml: string;
  tools: { name: string; desc: string }[];
}

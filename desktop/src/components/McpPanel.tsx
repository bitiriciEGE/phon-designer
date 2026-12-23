import React, { useEffect, useState } from 'react';
import { Bot, Check, Copy, Plug, Wrench } from 'lucide-react';
import { api } from '../lib/api';
import type { McpConfigData } from '../lib/types';

export const McpPanel: React.FC = () => {
  const [config, setConfig] = useState<McpConfigData | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    api.mcpConfig().then(setConfig).catch(() => {});
  }, []);

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  if (!config) {
    return (
      <div className="max-w-4xl mx-auto p-8 text-center text-xs text-zinc-500">
        MCP yapılandırması yükleniyor...
      </div>
    );
  }

  const jsonStr = JSON.stringify(config.mcp_json, null, 2);

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-5">
      <div className="bg-zinc-950/70 border border-zinc-800 rounded-2xl p-6 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
            <Plug className="w-5 h-5 text-indigo-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">MCP Sunucusu — Yapay Zekâ Ajanı Bağlantısı</h2>
            <p className="text-xs text-zinc-400">
              Antigravity, Claude Desktop, Codex veya Cursor'u bağlayarak tüm uygulamaları analiz ettirebilir ve tek komutla klasörletebilirsiniz.
            </p>
          </div>
        </div>
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
          <Bot className="w-4 h-4 shrink-0" />
          Ajanlar ana ekranı doğrudan değiştirebilir; motor her yazma işleminden önce <strong>otomatik yedek</strong> alır ve bu masaüstü ekranını anlık günceller.
        </div>
      </div>

      {/* JSON Config */}
      <div className="bg-zinc-950/70 border border-zinc-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-200">
            Antigravity / Claude Desktop / Cursor JSON Yapılandırması
          </span>
          <button
            type="button"
            onClick={() => copyText('json', jsonStr)}
            className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-200 flex items-center gap-1.5 transition"
          >
            {copiedKey === 'json' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === 'json' ? 'Kopyalandı' : 'Kopyala'}
          </button>
        </div>
        <pre className="p-4 text-[11.5px] font-mono text-sky-200 overflow-x-auto bg-black/50">
          {jsonStr}
        </pre>
      </div>

      {/* Codex TOML Config */}
      <div className="bg-zinc-950/70 border border-zinc-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-200">Codex CLI (`config.toml`) Yapılandırması</span>
          <button
            type="button"
            onClick={() => copyText('toml', config.codex_toml)}
            className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-200 flex items-center gap-1.5 transition"
          >
            {copiedKey === 'toml' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === 'toml' ? 'Kopyalandı' : 'Kopyala'}
          </button>
        </div>
        <pre className="p-4 text-[11.5px] font-mono text-emerald-200 overflow-x-auto bg-black/50">
          {config.codex_toml}
        </pre>
      </div>

      {/* Tools Catalog */}
      <div className="bg-zinc-950/70 border border-zinc-800 rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
          <Wrench className="w-4 h-4 text-zinc-400" />
          Sunulan MCP Araçları ({config.tools.length})
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {config.tools.map((t) => (
            <div key={t.name} className="p-3 rounded-xl bg-zinc-900/70 border border-zinc-800/80">
              <code className="text-xs font-semibold text-sky-300">{t.name}</code>
              <p className="text-[11px] text-zinc-400 mt-1">{t.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

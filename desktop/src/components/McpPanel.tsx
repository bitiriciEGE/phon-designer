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
    setTimeout(() => setCopiedKey(null), 1600);
  };

  if (!config) {
    return (
      <div className="max-w-4xl mx-auto p-8 text-center text-xs text-white/50">
        MCP yapılandırması yükleniyor…
      </div>
    );
  }

  const jsonStr = JSON.stringify(config.mcp_json, null, 2);

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-5">
      <div className="apple-panel rounded-[22px] p-5 space-y-3.5">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#5e5ce6]/20 border border-[#5e5ce6]/35 flex items-center justify-center">
            <Plug className="w-5 h-5 text-[#b4b3ff]" />
          </div>
          <div>
            <h2 className="text-[15px] type-title text-white">MCP Sunucusu</h2>
            <p className="type-caption text-white/55 mt-0.5">
              Antigravity, Claude, Codex veya Cursor’u bağlayarak uygulamaları analiz ettirip klasörletebilirsiniz.
            </p>
          </div>
        </div>
        <div className="rounded-xl bg-[#30d158]/10 border border-[#30d158]/25 px-4 py-2.5 text-xs text-white/85 flex items-center gap-2.5">
          <Bot className="w-4 h-4 shrink-0 text-[#66e687]" />
          <span>
            Her ajan yazma işleminden önce <strong>otomatik yedek</strong> alınır ve bu ekran WebSocket üzerinden anında güncellenir.
          </span>
        </div>
      </div>

      {/* JSON Config */}
      <div className="apple-panel rounded-[22px] overflow-hidden">
        <div className="px-5 py-3 border-b border-white/[0.06] flex items-center justify-between">
          <span className="text-xs font-medium text-white">
            Antigravity / Claude Desktop / Cursor (JSON)
          </span>
          <button
            type="button"
            onClick={() => copyText('json', jsonStr)}
            className="apple-btn rounded-xl px-3 py-1.5 text-xs font-medium flex items-center gap-1.5"
          >
            {copiedKey === 'json' ? <Check className="w-3.5 h-3.5 text-[#30d158]" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === 'json' ? 'Kopyalandı' : 'Kopyala'}
          </button>
        </div>
        <pre className="p-5 text-[11.5px] font-mono text-[#a5d6ff] overflow-x-auto bg-black/35">
          {jsonStr}
        </pre>
      </div>

      {/* Codex TOML Config */}
      <div className="apple-panel rounded-[22px] overflow-hidden">
        <div className="px-5 py-3 border-b border-white/[0.06] flex items-center justify-between">
          <span className="text-xs font-medium text-white">
            Codex CLI (<code>config.toml</code>)
          </span>
          <button
            type="button"
            onClick={() => copyText('toml', config.codex_toml)}
            className="apple-btn rounded-xl px-3 py-1.5 text-xs font-medium flex items-center gap-1.5"
          >
            {copiedKey === 'toml' ? <Check className="w-3.5 h-3.5 text-[#30d158]" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === 'toml' ? 'Kopyalandı' : 'Kopyala'}
          </button>
        </div>
        <pre className="p-5 text-[11.5px] font-mono text-[#7ee787] overflow-x-auto bg-black/35">
          {config.codex_toml}
        </pre>
      </div>

      {/* Tools Catalog */}
      <div className="apple-panel rounded-[22px] p-5 space-y-3.5">
        <div className="flex items-center gap-2 text-xs type-title text-white">
          <Wrench className="w-4 h-4 text-[#0a84ff]" />
          Sunulan MCP Araçları ({config.tools.length})
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {config.tools.map((t) => (
            <div key={t.name} className="apple-row rounded-xl p-3.5">
              <code className="text-xs font-semibold text-[#7bc0ff]">{t.name}</code>
              <p className="text-[11px] text-white/58 mt-1 leading-relaxed">{t.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

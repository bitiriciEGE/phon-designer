"""Unified entrypoint for frozen (PyInstaller) and dev execution.

Modes:
  --mode api    Start the authenticated FastAPI + WebSocket backend (default)
  --mode mcp    Start the stdio MCP server
  --mode check  Verify imports and list registered MCP tools, then exit 0
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys


def main() -> int:
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

    parser = argparse.ArgumentParser(description="Phon Designer Backend Launcher")
    parser.add_argument(
        "--mode",
        choices=("api", "mcp", "check"),
        default="api",
        help="Execution mode",
    )
    args = parser.parse_args()

    if args.mode == "check":
        from phon_designer import mcp_server

        async def _check() -> list[str]:
            tools = await mcp_server.mcp.list_tools()
            return [t.name for t in tools]

        if sys.platform == "win32":
            tool_names = asyncio.run(_check(), loop_factory=asyncio.SelectorEventLoop)
        else:
            tool_names = asyncio.run(_check())
        print(json.dumps({"ok": True, "mcp_tools": tool_names}, ensure_ascii=False))
        return 0

    if args.mode == "mcp":
        from phon_designer import mcp_server

        mcp_server.main()
        return 0

    from phon_designer import api_server

    api_server.main()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

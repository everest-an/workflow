<p align="center">
  <img src="assets/workflow-10s.gif" alt="WorkFlow demo" width="980" />
</p>

<p align="center">
      <img src="assets/github banner.png" alt="WorkFlow" style="max-width: 100%; height: auto;" />
</p>

<p align="center">
  <a href="#workflow-">English</a>
  &nbsp;|&nbsp;
  <a href="README.zh-CN.md">中文</a>
</p>

# WorkFlow 🐙

<p align="center">
  <a href="https://awareness.market"><img src="https://img.shields.io/badge/Documentation-Awareness-3B82F6?style=for-the-badge&logo=readthedocs&logoColor=white" alt="Documentation" /></a>
  <a href="https://discord.com/invite/nMDrT538Qa"><img src="https://img.shields.io/badge/Discord-Join%20Community-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-22C55E?style=for-the-badge&logo=opensourceinitiative&logoColor=white" alt="Apache 2.0 License" /></a>
  <a href="https://awareness.market"><img src="https://img.shields.io/badge/Built%20by-Awareness-A855F7?style=for-the-badge&logo=sparkles&logoColor=white" alt="Built by Awareness" /></a>
</p>

> The AI agent that never forgets — and keeps every workflow in motion. Built by [Awareness](https://awareness.market).

WorkFlow is an **AI agent platform** with **long-term memory**, **CLI + desktop + messaging workflows**, **MCP tools and skills**, **automation**, and **OpenClaw-compatible migration**.

**WorkFlow** is built around one idea: work should flow. Memory carries context forward, multiple agents run in parallel, and every task hands off cleanly instead of starting over. The octopus is still our mascot — eight arms, zero dropped threads.

Powered by **Awareness Memory**, which achieves **95.6% Recall@5 on [LongMemEval](https://arxiv.org/abs/2410.10813)** (ICLR 2025) — the industry benchmark for long-term conversational memory. Built on [OpenClaw](https://openclaw.ai) (247K+ stars), the open-source AI agent framework.

---

## Quick Navigation

- **Quick Install**: Desktop app or CLI in under a minute
- **Getting Started**: First memory-enabled chat in 3 minutes
- **CLI vs Messaging**: Choose terminal mode or channel mode (Telegram/WhatsApp/Discord)
- **MCP Tools & Skills**: Connect tool calls, workflows, and reusable skills
- **Migrating from OpenClaw**: Keep your agent workflow and add memory
- **Community**: Discord support and release updates

---

## Why WorkFlow?

Real work arrives as a flow, not a queue. WorkFlow keeps it moving:

| Flow principle | WorkFlow |
|---------|-----------|
| Context carries forward | Persistent memory across all conversations |
| Work runs in parallel | Multiple agents collaborating simultaneously |
| No environment blocks the flow | Runs on Windows, macOS, Linux — talk via Telegram, WhatsApp, Slack |
| No central bottleneck | Each agent has its own memory + context |

---

## What Makes WorkFlow Different

| | WorkFlow | Other agents |
|---|---|---|
| **Memory** | 95.6% R@5 on LongMemEval (ICLR 2025) | No persistent memory, or basic summarization |
| **Multi-agent** | Parallel agents with shared memory pool | Single agent only |
| **Install** | One download, double-click — no terminal | Requires Node, Python, config files |
| **Channels** | Telegram, WhatsApp, WeChat, Slack, Signal, Discord | CLI only |
| **Benchmark** | Hybrid BM25+Vector, 0 LLM calls | LLM-dependent recall |

---

## Features

- **🧠 Persistent Memory** — Knowledge cards, perception signals (contradiction, pattern, resonance), and cross-session recall. Your AI remembers who you are, what you decided, and what you care about.
- **🐙 Multi-Agent Collaboration** — Spawn isolated agents for parallel workstreams. Each agent works independently; all agents share the same long-term memory.
- **⚡ One-Click Install** — Download, double-click, done. No terminal, no Node.js, no Git required.
- **📱 Talk from Anywhere** — Connect Telegram, WhatsApp, WeChat, Slack, Signal, or Discord. Your agent works while you're away.
- **🔍 Memory Benchmark Leader** — 95.6% Recall@5 on LongMemEval. Zero LLM calls. Hybrid BM25+Vector search.
- **🌍 Cross-Platform** — Windows, macOS, Linux. One binary, three platforms.
- **🔄 Auto Upgrade** — Follows OpenClaw releases automatically. No manual updates.

---

## Memory Benchmark: LongMemEval (ICLR 2025)

WorkFlow's memory is powered by **Awareness Memory**, evaluated on the industry-standard [LongMemEval](https://arxiv.org/abs/2410.10813) benchmark.

```
╔══════════════════════════════════════════════════════════════╗
║   Awareness Memory — LongMemEval Benchmark Results           ║
║                                                              ║
║   Recall@1    77.6%       Recall@5    95.6%  ◀ PRIMARY       ║
║   Recall@3    91.8%       Recall@10   97.4%                  ║
║                                                              ║
║   Method:     Hybrid RRF (BM25 + Vector)                     ║
║   LLM Calls:  0       Hardware:  M1 8GB, 14 min             ║
╚══════════════════════════════════════════════════════════════╝
```

```
┌─────────────────────────────────────────────────────────────┐
│          Long-Term Memory Retrieval — R@5 Leaderboard       │
├─────────────────────────────────┬───────────┬───────────────┤
│  System                         │  R@5      │  Note         │
├─────────────────────────────────┼───────────┼───────────────┤
│  MemPalace (ChromaDB raw)       │  96.6%    │  R@5 only *   │
│  ★ Awareness Memory (Hybrid)    │  95.6%    │  Hybrid RRF   │
│  OMEGA                          │  95.4%    │  QA Accuracy  │
│  Supermemory                    │  81.6%    │  QA Accuracy  │
│  Zep / Graphiti                 │  71.2%    │  QA Accuracy  │
│  GPT-4o (full context)          │  60.6%    │  QA Accuracy  │
├─────────────────────────────────┴───────────┴───────────────┤
│  * MemPalace 96.6% is R@5 only, not QA Accuracy.           │
└─────────────────────────────────────────────────────────────┘
```

```
┌─────────────────────────────────────────────────────────────┐
│     R@5 by Question Type                                    │
│                                                             │
│  knowledge-update        ████████████████████████████ 100%  │
│  multi-session           ███████████████████████████▋  98.5%│
│  single-session-asst     ███████████████████████████▌  98.2%│
│  temporal-reasoning      █████████████████████████▊    94.7%│
│  single-session-user     ████████████████████████▎     88.6%│
│  single-session-pref     ███████████████████████▏      86.7%│
│                                                             │
│  Overall                 █████████████████████████▉    95.6%│
└─────────────────────────────────────────────────────────────┘
```

Zero LLM calls. Hybrid BM25+Vector retrieval. [Full benchmark details →](https://github.com/edwin-hao-ai/Awareness/tree/main/benchmarks/longmemeval)

---

## Quick Start

### Option 1: Desktop App (Recommended)

Download from [awareness.market/download](https://awareness.market/download) or [GitHub Releases v0.5.1](https://github.com/everest-an/workflow/releases/tag/v0.5.1):

| Platform | Download |
|---|---|
| **Windows** | [WorkFlow-0.5.1-x64.exe](https://github.com/everest-an/workflow/releases/download/v0.5.1/WorkFlow-0.5.1-x64.exe) |
| **macOS** | [Download page](https://awareness.market/download) (signed build) |

Windows 0.5.1 is self-contained (bundled Node + OpenClaw + memory plugin), includes the WorkFlow Recorder and the terminal/window lifecycle fixes. Double-click to install. No terminal required.

### Option 2: CLI (Advanced)

```bash
npx @awareness.market/claw
```

---

## Getting Started (3 Minutes)

1. Install WorkFlow Desktop or run the CLI installer.
2. Send your first message in chat.
3. Ask a follow-up question that depends on prior context.
4. Verify that memory recall is used automatically.

This is the fastest way to validate WorkFlow as an **AI agent with persistent memory** rather than a stateless assistant.

---

## CLI vs Messaging Channels

WorkFlow supports both **CLI workflows** and **messaging workflows**.

- **CLI mode**: Best for developers, scripts, and terminal-first automation.
- **Messaging mode**: Best for teams and non-technical users via Telegram, WhatsApp, WeChat, Slack, Signal, and Discord.

Use CLI when you need deterministic command/control. Use messaging when you need always-on agent access from mobile and team chat.

---

## MCP Tools and Skills

WorkFlow works with **MCP tools** and reusable **skills** so agents can call external capabilities safely and repeatedly.

- Use MCP tools for structured integrations and tool-calling workflows.
- Use skills for repeatable playbooks and team-level automation.
- Combine memory + tools + skills to reduce repeated prompt engineering.

---

## Migrating from OpenClaw

Already using OpenClaw? WorkFlow is designed for **OpenClaw-compatible migration**.

- WorkFlow wraps OpenClaw instead of forking/replacing it.
- Keep existing agent workflows and channels.
- Add long-term memory and desktop UX incrementally.

Migration path: install WorkFlow, validate first chat, then move your daily workflow gradually.

---

## Documentation and Community

- Docs: [awareness.market](https://awareness.market)
- Releases: [GitHub Releases](https://github.com/everest-an/workflow/releases)
- Discord: [Join Community](https://discord.com/invite/nMDrT538Qa)

If WorkFlow is useful to your team, please star the repo to help more builders discover it.

---

## How Memory Works

Every conversation feeds WorkFlow's memory loop:

```
You talk to WorkFlow
      ↓
WorkFlow captures knowledge cards
  (decisions, preferences, facts, contradictions)
      ↓
Awareness Memory indexes them
  (BM25 + Vector hybrid, 0 LLM calls)
      ↓
Next conversation: WorkFlow recalls relevant context
  before you even ask
      ↓
Your AI gets smarter with every session
```

Memory types WorkFlow tracks:
- **Knowledge cards** — facts, decisions, preferences you've stated
- **Perception signals** — contradictions, recurring patterns, strong resonance moments
- **Temporal reasoning** — what you knew when, how your views changed over time
- **Cross-session continuity** — picks up exactly where you left off

---

## Architecture

```
WorkFlow (this project)
  └── wraps OpenClaw (open-source AI agent, 247K+ stars)
       └── pre-configured with Awareness Memory plugin
            └── hybrid search (BM25 + Vector, Hybrid RRF)
            └── perception signals (contradiction, pattern, resonance)
            └── cross-device sync via Awareness cloud
```

---

## Development

```bash
# CLI
cd packages/cli && npm start

# Desktop
cd packages/desktop && npm run dev
```

---

## License

Apache 2.0 — Built by [Awareness](https://awareness.market).

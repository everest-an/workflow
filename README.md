<p align="center">
  <img src="assets/workflow-10s.gif" alt="WorkFlow demo" width="980" />
</p>

<p align="center">
      <img src="assets/github banner.png" alt="WorkFlow" style="max-width: 100%; height: auto;" />
</p>

<p align="center">
  <a href="#workflow-">English</a>
  &nbsp;|&nbsp;
  <a href="README.zh-CN.md">涓枃</a>
</p>

# WorkFlow 馃悪

<p align="center">
  <a href="https://awareness.market"><img src="https://img.shields.io/badge/Documentation-Awareness-3B82F6?style=for-the-badge&logo=readthedocs&logoColor=white" alt="Documentation" /></a>
  <a href="https://discord.com/invite/nMDrT538Qa"><img src="https://img.shields.io/badge/Discord-Join%20Community-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-22C55E?style=for-the-badge&logo=opensourceinitiative&logoColor=white" alt="Apache 2.0 License" /></a>
  <a href="https://awareness.market"><img src="https://img.shields.io/badge/Built%20by-Awareness-A855F7?style=for-the-badge&logo=sparkles&logoColor=white" alt="Built by Awareness" /></a>
</p>

> The AI agent that never forgets 鈥?and keeps every workflow in motion. Built by [Awareness](https://awareness.market).

WorkFlow is an **AI agent platform** with **long-term memory**, **CLI + desktop + messaging workflows**, **MCP tools and skills**, **automation**, and **OpenClaw-compatible migration**.

**WorkFlow** is built around one idea: work should flow. Memory carries context forward, multiple agents run in parallel, and every task hands off cleanly instead of starting over. The octopus is still our mascot 鈥?eight arms, zero dropped threads.

Powered by **Awareness Memory**, which achieves **95.6% Recall@5 on [LongMemEval](https://arxiv.org/abs/2410.10813)** (ICLR 2025) 鈥?the industry benchmark for long-term conversational memory. Built on [OpenClaw](https://openclaw.ai) (247K+ stars), the open-source AI agent framework.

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
| No environment blocks the flow | Runs on Windows, macOS, Linux 鈥?talk via Telegram, WhatsApp, Slack |
| No central bottleneck | Each agent has its own memory + context |

---

## What Makes WorkFlow Different

| | WorkFlow | Other agents |
|---|---|---|
| **Memory** | 95.6% R@5 on LongMemEval (ICLR 2025) | No persistent memory, or basic summarization |
| **Multi-agent** | Parallel agents with shared memory pool | Single agent only |
| **Install** | One download, double-click 鈥?no terminal | Requires Node, Python, config files |
| **Channels** | Telegram, WhatsApp, WeChat, Slack, Signal, Discord | CLI only |
| **Benchmark** | Hybrid BM25+Vector, 0 LLM calls | LLM-dependent recall |

---

## Features

- **馃 Persistent Memory** 鈥?Knowledge cards, perception signals (contradiction, pattern, resonance), and cross-session recall. Your AI remembers who you are, what you decided, and what you care about.
- **馃悪 Multi-Agent Collaboration** 鈥?Spawn isolated agents for parallel workstreams. Each agent works independently; all agents share the same long-term memory.
- **鈿?One-Click Install** 鈥?Download, double-click, done. No terminal, no Node.js, no Git required.
- **馃摫 Talk from Anywhere** 鈥?Connect Telegram, WhatsApp, WeChat, Slack, Signal, or Discord. Your agent works while you're away.
- **馃攳 Memory Benchmark Leader** 鈥?95.6% Recall@5 on LongMemEval. Zero LLM calls. Hybrid BM25+Vector search.
- **馃實 Cross-Platform** 鈥?Windows, macOS, Linux. One binary, three platforms.
- **馃攧 Auto Upgrade** 鈥?Follows OpenClaw releases automatically. No manual updates.

---

## Memory Benchmark: LongMemEval (ICLR 2025)

WorkFlow's memory is powered by **Awareness Memory**, evaluated on the industry-standard [LongMemEval](https://arxiv.org/abs/2410.10813) benchmark.

```
鈺斺晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晽
鈺?  Awareness Memory 鈥?LongMemEval Benchmark Results           鈺?
鈺?                                                             鈺?
鈺?  Recall@1    77.6%       Recall@5    95.6%  鈼€ PRIMARY       鈺?
鈺?  Recall@3    91.8%       Recall@10   97.4%                  鈺?
鈺?                                                             鈺?
鈺?  Method:     Hybrid RRF (BM25 + Vector)                     鈺?
鈺?  LLM Calls:  0       Hardware:  M1 8GB, 14 min             鈺?
鈺氣晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨晲鈺愨暆
```

```
鈹屸攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹?
鈹?         Long-Term Memory Retrieval 鈥?R@5 Leaderboard       鈹?
鈹溾攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹?
鈹? System                         鈹? R@5      鈹? Note         鈹?
鈹溾攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹尖攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹尖攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹?
鈹? MemPalace (ChromaDB raw)       鈹? 96.6%    鈹? R@5 only *   鈹?
鈹? 鈽?Awareness Memory (Hybrid)    鈹? 95.6%    鈹? Hybrid RRF   鈹?
鈹? OMEGA                          鈹? 95.4%    鈹? QA Accuracy  鈹?
鈹? Supermemory                    鈹? 81.6%    鈹? QA Accuracy  鈹?
鈹? Zep / Graphiti                 鈹? 71.2%    鈹? QA Accuracy  鈹?
鈹? GPT-4o (full context)          鈹? 60.6%    鈹? QA Accuracy  鈹?
鈹溾攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹粹攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹粹攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹?
鈹? * MemPalace 96.6% is R@5 only, not QA Accuracy.           鈹?
鈹斺攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹?
```

```
鈹屸攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹?
鈹?    R@5 by Question Type                                    鈹?
鈹?                                                            鈹?
鈹? knowledge-update        鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅 100%  鈹?
鈹? multi-session           鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枊  98.5%鈹?
鈹? single-session-asst     鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枌  98.2%鈹?
鈹? temporal-reasoning      鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枈    94.7%鈹?
鈹? single-session-user     鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻?    88.6%鈹?
鈹? single-session-pref     鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枏      86.7%鈹?
鈹?                                                            鈹?
鈹? Overall                 鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枅鈻堚枆    95.6%鈹?
鈹斺攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹?
```

Zero LLM calls. Hybrid BM25+Vector retrieval. [Full benchmark details 鈫抅(https://github.com/edwin-hao-ai/Awareness/tree/main/benchmarks/longmemeval)

---

## Quick Start

### Option 1: Desktop App (Recommended)

Download from [awareness.market/download](https://awareness.market/download) or [GitHub Releases v0.6.2](https://github.com/everest-an/workflow/releases/tag/v0.6.2):

| Platform | Download |
|---|---|
| **Windows** | [WorkFlow-0.6.2-x64.exe](https://github.com/everest-an/workflow/releases/download/v0.6.2/WorkFlow-0.6.2-x64.exe) |
| **macOS** | [Download page](https://awareness.market/download) (signed build) |

Windows 0.6.2 is self-contained (bundled Node + OpenClaw + memory plugin), includes the WorkFlow Recorder with DeepSeek Flash semantic distillation + UIA replay (shadow check, human approval gate), WorkFlow Live (read-only screen assistant with DeepSeek Flash + Qwen3-TTS voice), the local-model download integrity + chat fixes, chat streaming performance fixes (batched stream updates, memoized message rows, single-pass Markdown), the terminal/window lifecycle fixes, and the sidebar wordmark fix. Double-click to install. No terminal required.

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
      鈫?
WorkFlow captures knowledge cards
  (decisions, preferences, facts, contradictions)
      鈫?
Awareness Memory indexes them
  (BM25 + Vector hybrid, 0 LLM calls)
      鈫?
Next conversation: WorkFlow recalls relevant context
  before you even ask
      鈫?
Your AI gets smarter with every session
```

Memory types WorkFlow tracks:
- **Knowledge cards** 鈥?facts, decisions, preferences you've stated
- **Perception signals** 鈥?contradictions, recurring patterns, strong resonance moments
- **Temporal reasoning** 鈥?what you knew when, how your views changed over time
- **Cross-session continuity** 鈥?picks up exactly where you left off

---

## Architecture

```
WorkFlow (this project)
  鈹斺攢鈹€ wraps OpenClaw (open-source AI agent, 247K+ stars)
       鈹斺攢鈹€ pre-configured with Awareness Memory plugin
            鈹斺攢鈹€ hybrid search (BM25 + Vector, Hybrid RRF)
            鈹斺攢鈹€ perception signals (contradiction, pattern, resonance)
            鈹斺攢鈹€ cross-device sync via Awareness cloud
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

Apache 2.0 鈥?Built by [Awareness](https://awareness.market).



# Customer Support AI Agent

An authenticated Fairwind support-agent prototype built with Next.js. It
combines Gemini intent routing and ordered tool planning, customer-policy
retrieval, read-only workspace lookups, and streaming chat and browser voice.
Gemini is optional; workspace writes are not implemented, and account actions
are simulations.

## Architecture

```mermaid
flowchart TB
  browser["Browser UI<br/>Chat · voice · results"]
  api["Next.js API<br/>Origin and auth · validation · SSE"]
  core["Agent core<br/>Safety gates · orchestration"]
  local["Explicit UI actions<br/>and local safety paths"]
  intent["Gemini classifier<br/>Intent and scope"]
  planner["Gemini planner<br/>Ordered tool plan"]
  tools["Server-side tool adapters<br/>Allowlist · authorization"]
  crm["Supabase CRM<br/>RLS-protected · read-only"]
  rag["Published customer docs<br/>Local or semantic retrieval"]
  simulated["Simulated account checks<br/>and actions"]
  decision["Structured response decision"]
  answer["Answer composer<br/>Grounded Gemini or local response"]

  browser --> api --> core
  core -->|"Explicit action or safety gate"| local --> decision
  core -->|"Natural-language request"| intent --> planner
  planner --> tools
  tools --> crm
  tools --> rag
  tools --> simulated
  tools --> decision
  planner --> decision
  decision --> answer --> api --> browser
```

### Request lifecycle

1. The browser sends a chat message or voice transcript to
   `POST /api/support/agent`. The route checks origin and authentication,
   validates bounded input, and streams Server-Sent Events.
2. The agent core handles explicit UI actions and safety-sensitive paths
   locally. For other natural-language requests, Gemini classifies intent and
   scope, then proposes an ordered plan using the server-provided tool catalog.
3. The server—not Gemini—enforces authorization and tool allowlists. It runs
   approved read operations, searches published customer guidance, and refuses
   workspace writes.
4. A structured response decision controls whether to answer, clarify, or
   escalate. The answer uses Gemini or a local renderer; model output cannot
   change the decision or grant access.

For workspace-record requests, Gemini classifies the requested scope before
broad CRM searches. For active-chat follow-ups, it receives only the selected
record type; the server resolves the record identifier locally. CRM results
are formatted server-side and never sent to Gemini for planning or composition.

The main implementation areas are:

| Area | Responsibility |
| --- | --- |
| `src/app/support-agent/` | Chat, voice, workspace result cards, quick actions, and live traces |
| `src/app/api/support/agent/route.ts` | Origin/auth checks, request limits, workspace profile loading, and SSE |
| `src/lib/support/agent-core.js` | Model planning, tool orchestration, safety checks, and response decisions |
| `src/lib/support/agent.server.ts` and `agent-crm.js` | Server-only providers, identity checks, and workspace data adapters |
| `src/lib/support/agent-documents.js`, `agent-rag.js`, `agent-vector-store.js` | Markdown approval, chunking, retrieval, and local index |
| `knowledge-base/customer-facing/` and `scripts/ingest-support-agent-markdown.mjs` | Curated corpus and embedding ingestion |
| `supabase/migrations/` | Read-only workspace RPCs and supporting database changes |

## Retrieval and chunking

Only Markdown with frontmatter `title`, `audience: customer`, and
`status: published` enters the customer-facing corpus. Internal or draft
content is skipped. `module` and an HTTPS `source_url` are optional metadata.

Chunking is heading-first, then word-bounded:

- Each Markdown heading starts a new section; chunks never cross a heading
  boundary, and heading text remains in the chunk.
- Long sections are split into at most **360 whitespace-delimited words** with
  a **60-word overlap** between adjacent chunks. Short sections stay short.
- Chunk IDs are deterministic from the source path and chunk sequence, and
  source metadata is retained for citations.

The heading boundary keeps unrelated topics from blending; the overlap
preserves context when a passage crosses a size limit. This is intentionally a
simple word-based strategy, not model-token-aware chunking, so actual token
counts vary with the text.

With Gemini configured, ingestion embeds approved chunks using
`gemini-embedding-001` (1536 dimensions) and stores them in
`.local-data/support-agent-vectors.json`. At query time, the agent embeds the
query, ranks by cosine similarity, and returns at most six matches. Tier
filtering happens after that retrieval limit, so fewer than six eligible
documents may remain. Without Gemini, published Markdown can still be searched
with local 384-dimensional hashed vectors and lexical overlap. The local JSON
index avoids operating a separate vector database, but requires rebuilding or
deploying the index with the application. Vercel builds include the reviewed
snapshot at `deployment-data/support-agent-vectors.json`.

The final grounding check combines a fixed similarity threshold with normalized
query-term overlap. Similarity is a retrieval heuristic, not a calibrated
probability or a claim-by-claim verification of generated text.

## Trust boundaries and trade-offs

- **Workspace data stays server-side.** Supabase Auth verifies the signed-in
  user; active workspace membership and RLS-protected RPCs scope read-only
  project and lead lookups. Workspace IDs are not sent to the browser. CRM
  records and CRM-derived answers are excluded from Gemini prompts and
  model-visible conversation history.
- **Local-first means less model use, not less authorization.** Explicit
  project quick actions, guarded account-action preconditions, CRM write
  refusals, and sensitive handoffs use local paths. Gemini selects intent and
  tools for ordinary natural-language requests. If intent classification is
  unavailable, the agent asks for clarification rather than guessing from
  keywords.
- **Input normalization is not a prompt-injection filter.** The API bounds
  and normalizes incoming text, removes hidden control/bidirectional
  formatting characters, and treats client-supplied assistant history as
  unverified user data. Natural-language instructions are preserved; route
  allowlists and server-side authorization remain the security boundaries.
- **RAG does not contain chat history or CRM records.** Recent non-CRM chat
  history may help Gemini plan and compose a response; it is separate from the
  indexed support documents.
- **Some actions are simulations only.** Subscription fields are read-only;
  contract checks and account actions are simulated. Project and lead records
  are not created, edited, or deleted, and customer-update text is only a
  draft.
- **Session account context is process-local.** Subscription and simulated
  contract context is cached by authenticated session and workspace, while
  membership is rechecked on each request. The cache expires after 24 hours of
  inactivity and is not shared across application instances.
- **Retrieval is deliberately bounded.** The top-six limit controls prompt
  size and cost but can omit a relevant lower-ranked document; the fixed
  grounding check reduces risk without proving every statement.

This is a prototype, not a production-hardened support system. Before
production use, add request rate limits, review Gemini data-retention settings,
verify the policies and database permissions for each environment, and
evaluate retrieval quality.

## Run locally

Requirements: Node.js 20.9 or later and npm.

```sh
npm install
```

Copy `.env.example` to `.env.local` (in PowerShell:
`Copy-Item .env.example .env.local`). Configure
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for
Fairwind sign-in and authenticated workspace reads. Gemini is optional; set
`SUPPORT_AGENT_GEMINI_API_KEY` to enable Gemini classification, planning,
composition, and semantic query embeddings. Keep Gemini credentials
server-side; never add a `NEXT_PUBLIC_` prefix.

```sh
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Without Gemini, local
responses and offline policy retrieval remain available; natural-language CRM
record requests ask for clarification instead of using keyword-based routing.

To inspect the approved Markdown files and chunk counts without making API
requests:

```sh
npm run support:agent:ingest -- --dry-run
```

To create or refresh the local vector index, configure the Gemini key and run:

```sh
npm run support:agent:ingest
```

Ingestion replaces stale chunks only in the `customer-facing-markdown` corpus.
The path can be overridden with `SUPPORT_AGENT_LOCAL_INDEX_PATH`; Gemini model
names and optional cost rates are listed in `.env.example`.

## Validate

```sh
npm test
npm run typecheck
npm run build
```

See [docs/support-agent.md](docs/support-agent.md) for detailed setup,
authentication and database requirements, deployment notes, and safety
behavior. Customer-policy files are curated snapshots of public-source
information and are not automatically synchronized.

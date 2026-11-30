# Customer Support AI Agent

An authenticated Fairwind support-agent prototype built with Next.js. It
combines Gemini intent routing and ordered tool planning, customer-policy
retrieval, read-only workspace lookups, and streaming chat and browser voice.
Gemini is optional; workspace writes are not implemented, and account actions
are simulations.

## Architecture

```mermaid
flowchart LR
  Browser --> API --> Agent
  Agent --> Gemini
  Agent --> Tools
  Gemini --> Tools
  Tools --> Data["CRM / docs / sim"]
```

### Agent request sequence

```mermaid
sequenceDiagram
  participant Core
  participant Gemini
  participant Tools

  Core->>Core: Local gates
  alt Model route
    Core->>Gemini: Classify
    Gemini-->>Core: Route
    Core->>Gemini: Plan
    Gemini-->>Core: Tool list
    Core->>Core: Validate plan
    loop If tools selected
      Core->>Tools: Execute next
      Tools-->>Core: Result
      opt More steps needed
        Core->>Gemini: Re-plan
        Gemini-->>Core: Next plan
        Core->>Core: Validate plan
      end
    end
  else Local action or response
    opt Tool needed
      Core->>Tools: Guarded action
      Tools-->>Core: Result
    end
  end
  Core->>Core: Response decision
  alt Gemini can compose
    Core->>Gemini: Compose
    Gemini-->>Core: Answer tokens
  else Local response
    Core->>Core: Render fallback
  end
```

### How the agent processes a request

`runSupportAgent` in `src/lib/support/agent-core.js` is the orchestrator.
Server-only dependencies in `src/lib/support/agent.server.ts` provide Gemini,
retrieval, and tool implementations. The model proposes classifications and
plans; the core validates those proposals, while server code owns permissions,
execution, and the final response decision.

1. **Validate at the API boundary.** `POST /api/support/agent` checks request
   origin and authentication, applies body and field limits, and normalizes
   untrusted text. Client-supplied assistant history is treated as unverified
   user content. The route streams progress, traces, and answer tokens as
   Server-Sent Events.
2. **Run local preflight gates.** Before calling Gemini, the core checks for
   explicit UI actions, sensitive requests, unsupported workspace writes, and
   recognized account-action requests. These narrow checks enforce local
   safety or action preconditions; they are not general natural-language intent
   routing. Workspace-record follow-ups are classified by Gemini, but the
   active record identifier stays on the server.
3. **Classify remaining requests.** When configured and needed, Gemini receives
   only the latest message and, when relevant, the selected record type—not the
   record ID, CRM contents, or conversation history. It returns a structured
   route such as `support_guidance`, `account_data`, `workspace_data`, or
   `other`. The core validates the route and its scope. An invalid or
   unavailable classification leads to a safe fallback or clarification, not
   a guessed route.
4. **Build and constrain a plan.** For model-routed requests, the planner gets
   the latest message, recent untrusted conversation context, the selected
   route, and completed non-CRM tool results. It proposes an ordered `tools`
   list, `responseMode` (`answer`, `clarify`, or `discovery`), and optional
   search query. The core validates the schema, rejects unknown or duplicate
   tools, applies route-specific allowlists, and sanitizes and bounds the
   search query. Local-only requests use a bounded fallback plan instead. If
   planning fails, the core uses that safe fallback rather than executing an
   invalid plan.
5. **Execute tools on the server.** The core runs allowed tools in plan order
   and records status, timing, and results. Where iterative planning applies,
   completed results are sent back as evidence for the next step; a completed
   tool cannot be repeated. Account- and workspace-scoped handlers verify
   identity, membership, ownership, and action preconditions as needed. CRM
   reads are read-only and CRM records never enter Gemini prompts.
   Support-document results are checked for grounding; account actions only
   prepare simulations.
6. **Make the response decision locally.** After tool execution, the core
   checks identity and tool errors, request sensitivity, action eligibility,
   retrieval confidence, and the planner's response mode. It creates a
   structured decision to answer, clarify, or require human review. Gemini
   cannot change this decision or authorize a tool.
7. **Compose and stream the answer.** When the decision allows it, Gemini
   phrases a response from permitted context and approved support evidence;
   otherwise a local renderer supplies the response. Sensitive,
   identity-unverified, or failed account checks use guarded local responses.
   If generation fails, the agent replaces any partial output with a complete
   local fallback.

**Example: “What plan am I on?”** Gemini classifies the request as
`account_data`; the planner selects a subscription read. Before running it, the
server verifies the signed-in identity and workspace membership, then reads
only approved fields through the authenticated Supabase session. The response
decision allows an account summary only when the checks succeed; otherwise,
the agent responds safely without guessing. No account state is changed.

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

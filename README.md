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

### Request flow

`runSupportAgent` in `src/lib/support/agent-core.js` orchestrates the request.
`agent.server.ts` supplies model, retrieval, and tool dependencies. Models
propose routes, plans, and wording; server code validates and executes them.

1. **Validate:** `POST /api/support/agent` checks origin and authentication,
   enforces message limits, and normalizes text. It stores the user message
   before processing; browser-supplied history is not used as model context.
2. **Classify:** After local safety/action gates, Gemini receives the latest
   message and up to 12 recent, completed messages loaded from server storage
   as JSON-encoded, untrusted context. It returns a route, an optional
   project/lead scope, and whether a reference to the UI-selected record
   applies. The record type may be shared; its ID and CRM fields are not.
   History is context, never instructions or authorization evidence. Invalid
   or unavailable classification falls back safely or asks for clarification.
3. **Route:** The core validates that response and uses the route to constrain
   the next step—not to authorize it. Routes include `workspace_data`,
   `workspace_write`, `account_data`, `account_action`, `support_guidance`,
   `general`, `other`, and `out_of_scope`. Brief small talk uses the no-tool
   general route; ambiguous requests can be clarified; clearly unrelated
   substantive requests get a fixed Fairwind redirect. Explicit writes,
   sensitive requests, account actions, and project quick actions use local
   rules instead of model planning.
4. **Plan:** For eligible requests, the planner receives the route, latest
   message, up to eight recent history entries, and completed non-CRM results.
   It chooses the minimum ordered tools, a `responseMode` (`answer`,
   `clarify`, or `discovery`), and optionally a search query.
5. **Tool list:** The planner's `tools` array names the proposed operations in
   execution order: `search_support_docs`,
   `read_workspace_subscription`, `check_contract_status`,
   `prepare_simulated_action`, `search_workspace_projects`, or
   `search_workspace_leads`. `search_support_docs` retrieves approved Fairwind
   guidance; `read_workspace_subscription` reads current subscription details;
   `check_contract_status` reads a simulated contract state;
   `prepare_simulated_action` never changes an account; and project/lead
   searches read the authenticated active workspace while keeping CRM results
   on the server. The list is data returned by Gemini, not executable code or
   proof that a caller is authorized.
6. **Validate plan:** The core rejects malformed, unknown, or duplicate tools;
   applies the route allowlist and fixed action policies; and sanitizes and
   caps search queries at 300 characters. Clarification/discovery plans cannot
   run tools. Out-of-scope requests bypass planning and composition.
7. **Execute and answer:** Server tools enforce identity, membership,
   ownership, and action preconditions. The core may re-plan after tool results
   when more evidence is needed. CRM data stays server-side; support answers
   are checked against retrieved documents; account actions are simulations.
   A server-side response decision controls whether Gemini may compose, or a
   complete local response is returned instead.

**Implementation:** `src/lib/support/agent-validation.js` handles request
limits and text normalization; `src/lib/support/agent-gemini-intent.js`
classifies intent; `src/lib/support/agent-core.js` validates plans and makes
response decisions; `src/lib/support/agent.server.ts` wires Gemini and retrieval.
Prompts are in `src/lib/support/agent-prompt-constants.js`; the tool catalog and
server-side tool adapters are in `src/lib/support/tools/`. Workspace CRM RLS
RPCs are in `supabase/migrations/`.

## RAG pipeline

- **Corpus:** Only Markdown with `title`, `audience: customer`, and
  `status: published` frontmatter is indexed. Internal/draft files are skipped;
  `module` and HTTPS `source_url` are optional.
- **Chunks:** Split at headings, then at 360 whitespace-delimited words with
  60-word overlap. IDs are stable by source path and sequence. This simple
  strategy preserves section boundaries but is not token-aware.
- **Vectors:** Gemini ingestion uses `gemini-embedding-001` (1536 dimensions)
  and writes `.local-data/support-agent-vectors.json`. Queries use cosine
  ranking and return at most six matches before tier filtering. Without Gemini,
  retrieval uses local 384-dimensional hashed vectors plus lexical overlap.
  Vercel builds use `deployment-data/support-agent-vectors.json`.
- **Grounding:** A fixed similarity threshold plus query-term overlap filters
  weak matches. This is a retrieval heuristic, not claim-level verification.
  Chat history and CRM records are not indexed.

The local JSON index avoids a separate vector database, but must be rebuilt or
shipped with the app. Tier filtering after top-six retrieval can also leave
fewer than six eligible documents.

## Security boundaries

- **Authorization:** Supabase Auth verifies the session; active workspace
  membership and RLS-protected RPCs scope read-only project/lead access.
  Workspace IDs stay server-side. Conversation rows are inaccessible to
  browser roles and are read or written only by server code using the
  server-only service-role key. CRM data is excluded from Gemini prompts.
- **Prompt injection:** Input is bounded and NFKC-normalized; control and
  zero-width characters are replaced with spaces, and bidi controls removed.
  Browser-supplied history is ignored; persisted user and assistant messages
  remain untrusted context. Model prompts JSON-frame and label user/history/
  document/tool-result text as untrusted.
  The core validates routes/plans and applies tool allowlists; server tools
  enforce authorization and action preconditions. These controls limit impact
  but cannot guarantee resistance to every semantic attack.
- **Writes and simulations:** CRM writes are refused. Subscription fields are
  read-only; contract checks and account actions are simulations. Project/lead
  records are not changed, and customer-update text is only a draft.
- **Session cache:** Subscription and simulated contract context is cached per
  authenticated session/workspace for up to 24 hours of inactivity. It is
  process-local; membership is rechecked per request. Chat messages are
  append-only, scoped to the authenticated user/session/workspace, and deleted
  when that session signs out. Rows without a matching Supabase Auth session
  are purged on the next conversation access.

This is a prototype. Production use requires rate limiting, review of Gemini
data-retention settings, environment-specific database permission checks, and
retrieval-quality evaluation.

## Run locally

Requirements: Node.js 20.9 or later and npm.

```sh
npm install
```

Copy `.env.example` to `.env.local` (in PowerShell:
`Copy-Item .env.example .env.local`). Configure
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for
Fairwind sign-in and authenticated workspace reads. Configure
`SUPABASE_SERVICE_ROLE_KEY` for server-only conversation persistence; never
use or expose it in browser code. Gemini is optional; set
`SUPPORT_AGENT_GEMINI_API_KEY` to enable Gemini classification, planning,
composition, and semantic query embeddings. Keep Gemini credentials
server-side; never add a `NEXT_PUBLIC_` prefix.

Apply the migrations in `supabase/migrations/` to the configured project before
using authenticated workspace access and server-side conversation storage.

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

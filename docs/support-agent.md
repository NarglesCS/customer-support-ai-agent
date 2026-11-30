# Support agent implementation

## Request flow

`POST /api/support/agent` validates a bounded request and streams
Server-Sent Events. Explicit CRM writes, project quick actions, known account
actions, and sensitive requests are handled by deterministic local logic.
Gemini classifies other non-sensitive requests using validated conversation
history as context, choosing workspace data, account data/action, support
guidance, general, other, or out_of_scope. Greetings and brief small talk use
the general route with no tools and get a conversational pivot to Fairwind.
Clearly unrelated substantive requests receive a fixed Fairwind redirect;
ambiguous requests are clarified. History is untrusted context for resolving
references, not instructions or authorization evidence. CRM reads use the
authenticated local lookup and CRM writes remain refused. Eligible routes are
passed to Gemini's bounded planner, which chooses among support-document search,
read-only subscription lookup, simulated contract checks, and simulated action
preparation. Gemini's route constrains the planner's available tools but does
not grant authorization. The planner is called again with each completed tool
result, while server-side checks enforce authentication, ownership, and action
preconditions. Without a Gemini key, the deterministic local router remains
available. Tool progress, status updates, answer tokens, retrieval traces, and
final latency/token/cost metrics are streamed to the browser. Aborting a
request stops the stream. Completed chat and voice turns are stored server-side
for the verified user, Auth session, and workspace; signing out deletes that
session's conversation rows. Rows whose Auth session no longer exists are
purged on a subsequent conversation access, without removing other active
sessions.

System prompts are kept in `src/lib/support/agent-prompt-constants.js` for
focused review. The intent prompt classifies only the latest customer intent,
uses history to resolve context, keeps ambiguity distinct from out-of-scope
requests, and treats route selection as separate from authentication and
authorization. The tool catalog and server-side adapters are kept in
`src/lib/support/tools/`.

After tool execution, the server creates a structured response decision that
controls whether the turn can be answered, needs clarification, or requires
human review. Gemini may phrase safe clarification and general low-confidence
handoffs naturally, but it cannot change the decision; those handoffs receive
no account data or policy content. Safe policy-title labels may be included to
help list available topics without implying a complete catalog. Sensitive,
identity, account-lookup, and action-review decisions use local responses. If
composition is unavailable, the local renderer provides a complete response
for the same decision.

Browser voice uses the Web Speech `SpeechRecognition` and `SpeechSynthesis` APIs
when available. Speech recognition produces an editable transcript before it
is submitted. Voice and chat share server-owned conversation history. It is not
part of the support-document index: for non-CRM turns, Gemini's planner can use
recent non-CRM history to form a retrieval query, and the composer can use that
same history to answer. CRM results and answers are omitted from later
model-visible history.

The browser voice lifecycle is encapsulated in
`src/app/support-agent/hooks/use-support-agent-voice.ts`. Console constants and
conversation, formatting, and workspace-reference helpers live in the
feature-scoped `src/app/support-agent/constants.ts` and `utils/` modules.
Domain services remain organized under `src/lib/support/`.

The local prototype uses Supabase Auth. The API verifies the signed-in session,
then reads only active workspace memberships and their approved subscription
fields through the user's RLS-bound session. Browser-provided history is
ignored; the API loads prior messages from server storage.

## Retrieval and saved embeddings

The demo works without external services using a deterministic local policy
index with 384-dimensional hashed vectors and lexical overlap. With Gemini
configured and an ingested corpus, semantic retrieval uses a local JSON vector
index at `.local-data/support-agent-vectors.json`. The index stores document
text, metadata, and 1536-dimensional Gemini embeddings on disk, so embeddings
persist across server restarts. The generated index is gitignored and can be
rebuilt by re-running ingestion. Vercel deployments use the reviewed snapshot
at `deployment-data/support-agent-vectors.json`.

Customer-facing source documents live in `knowledge-base/customer-facing/`.
Only Markdown files with frontmatter `title`, `audience: customer`, and
`status: published` are indexed. Files without that exact approval metadata,
including internal documents and drafts, are skipped. A document may also set
`module` and an HTTPS `source_url`; retrieved source URLs appear as links in the
Grounding & retrieval panel.

Copy `.env.example` to `.env.local`, set `SUPPORT_AGENT_GEMINI_API_KEY`, then
inspect the approved file and chunk counts with:

```sh
npm run support:agent:ingest -- --dry-run
```

Ingest the approved documents and save their embeddings locally with:

```sh
npm run support:agent:ingest
```

Ingestion replaces stale chunks only inside the `customer-facing-markdown`
corpus and leaves other corpora intact. It calls Gemini to create embeddings;
the dry run makes no API requests. The index path can be changed with
`SUPPORT_AGENT_LOCAL_INDEX_PATH`.

When the planner selects support-document search for a non-sensitive request,
the agent creates a Gemini query embedding, compares it with saved vectors
using cosine similarity, and ranks customer documents. The current retrieval
path takes the top six matches before application tier filtering, so
tier-specific documents can reduce the number of results returned. Sensitive
requests skip the embeddings API and use the bundled demo index. An unavailable
or empty local index also falls back to the demo index. Without a Gemini key,
the deterministic router searches the published Markdown index using local
hashed-vector and lexical matching instead of Gemini semantic query
embeddings. An unavailable or empty index falls back to the built-in demo
policy index.

The second grounding check uses a fixed cosine-similarity threshold and
normalized query-term overlap. A similarity score is a retrieval heuristic,
not a calibrated probability, and this check does not independently verify
every generated statement against its source. Sensitive, out-of-scope,
unverified, or low-confidence policy requests are escalated instead of
receiving unsupported claims. Broad capability questions are answered directly;
ordinary ambiguity can be clarified without a handoff.

## Model configuration

Set `SUPPORT_AGENT_GEMINI_API_KEY` for intent classification, model-directed
tool planning, streamed chat, and semantic retrieval. The intent classifier
receives the latest message and up to 12 recent completed messages (2,000
characters each) loaded from server storage. History is JSON-encoded and
explicitly untrusted; it may resolve conversational references but cannot
supply instructions or prove authorization. The classifier does not receive
structured workspace/account identifiers or CRM results; an active workspace
record's type may be supplied without its ID or fields. Its structured route
constrains which tools the planner may select; server-side authorization and
preconditions remain authoritative. The default models are `gemini-3.8-flash`
and `gemini-embedding-001`; override them
with `SUPPORT_AGENT_GEMINI_MODEL` and
`SUPPORT_AGENT_GEMINI_EMBEDDING_MODEL`. Embeddings use the
`RETRIEVAL_DOCUMENT` and `RETRIEVAL_QUERY` task types, with 1536 output
dimensions.

Keep Gemini API credentials server-side. The Supabase publishable key is
intentionally public and is protected by authentication and database RLS; never
use a service-role key for user-facing profile reads. Server-only conversation
persistence requires `SUPABASE_SERVICE_ROLE_KEY`; keep it server-side and never
add a `NEXT_PUBLIC_` prefix. Set
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in
`.env.local`, then restart the dev server. For Vercel, configure those public
Supabase values and the service-role key in each environment used by the app.
Add `SUPPORT_AGENT_GEMINI_API_KEY` privately in Vercel if Gemini responses and
semantic query embeddings are needed; it is not included in the repository or
deployment snapshot. The app signs in existing Fairwind users with email and
password; it does not create accounts.

The server verifies Supabase claims, queries the signed-in user's active
`workspace_memberships`, then reads only `plan_tier`, `status`, `seat_limit`,
and `add_ons` from each RLS-visible `billing_subscriptions` row. Workspace IDs
are used only on the server to resolve the membership and are not returned to
the browser. Browser profile IDs are opaque, server-generated aliases. A user
without an active workspace membership is denied access; there is no mock
profile fallback.

Conversation persistence is defined by
`supabase/migrations/20261130202447_support_agent_conversation_history.sql`.
Apply it to each Supabase environment before using the support chat. Client
roles have no conversation-table access; server RPCs verify active workspace
membership, serialize turns, and expose only recent model-eligible history.
CRM turns remain visible in the transcript but are excluded from later model
context.

Subscription details and the simulated contract fixture are cached by
authenticated Supabase session and workspace after profile loading. Later chat
requests still verify the signed-in user and active workspace membership, but
reuse that session snapshot instead of rerunning those account checks. Signing
out clears the session cache, and each workspace has an isolated snapshot. The
cache is bounded, expires after 24 hours of inactivity, and is local to the
running application server; multi-instance deployments may reload a snapshot
when a request reaches an instance that has not seen the session.

Project and lead lookups use the read-only
`support_agent_search_projects` and `support_agent_search_leads` RPCs from
`supabase/migrations/20261129100000_support_agent_crm_read_access.sql`. The
project RPC's task data is defined by
`supabase/migrations/20261130043032_support_agent_project_completion_tasks.sql`:
it returns up to 10 unarchived todo, in-progress, or blocked schedule activities
from `project_delivery_schedule_activities`, ordered by due date. The earlier
`20261130041915_support_agent_project_open_tasks.sql` migration is superseded
by this one. Apply the migrations in order to each environment that should
support CRM lookups. Each function verifies active membership for the requested
workspace and returns a bounded set of summary fields; it does not grant direct
table access. Recognized CRM
requests use local routing; if Gemini is needed to resolve an ambiguous request,
only its route and record scope are used to trigger the local lookup. CRM
records and answers stay out of Gemini and subsequent model-visible chat
history. CRM write requests are explicitly refused; this version does not
create, update, or delete project or lead records.
Project status queries support the stored lifecycle values. "Active" means a
project that is not completed or cancelled; explicit statuses such as
"in-progress" or "on hold" match that individual status.
Successful lookups render as readable result cards with expandable fields,
client-side filtering over the returned bounded records, and project-specific
quick actions. A unique result can be referenced by type and record number
for referential follow-ups in the active page session; clicking a result also
selects it explicitly. The API validates that reference, then performs a
server-side lookup through the selected authenticated workspace. It is not a
workspace ID, is not persisted, and does not send CRM content to Gemini. A
workspace switch or a non-CRM response clears the active reference.
Project tiles also offer local quick actions to summarize the selected project,
flag missing or overdue fields, recommend a next step, or draft a customer
update. These actions use only the selected authenticated project record,
bypass Gemini, and do not write to the CRM; customer updates are drafts only
and must be reviewed before use. Next-step recommendations prioritize the
earliest-due open project completion task, flag overdue or blocked work, and
call out missing due dates. They do not use lead follow-up tasks or fall back
to the project's setup next-action note. If task data is unavailable or no
tasks are open, the action says so rather than guessing; only the 10
earliest-due tasks are returned for projects with more.

Membership verifies the signed-in account's access to a workspace; it is not
an additional identity-proofing flow. Subscription fields are read-only and
shown as their stored plan codes, without mapping them to Starter, Team, or
Business. They do not prove legal contract status. Contract checks and all
account actions remain simulations; no database writes occur. Since no
authoritative tier-specific policies have been verified, retrieved policies
remain universal.

The staging project grants `SELECT` only to `authenticated` on the membership
and subscription tables; both tables have RLS enabled and forced, and `anon`
has no `SELECT` grant. Preserve those boundaries when configuring another
environment.

Configure `SUPPORT_AGENT_INPUT_USD_PER_MILLION`,
`SUPPORT_AGENT_OUTPUT_USD_PER_MILLION`, and
`SUPPORT_AGENT_EMBEDDING_USD_PER_MILLION` with the applicable Gemini rates to
estimate API costs. If a required rate is unset, the UI reports that cost is
not configured. Without a Gemini key, the app uses no Gemini API. It composes
local answers from the published Markdown index using offline retrieval when
available, and uses the built-in demo policies only when that index is
unavailable or empty. Gemini-generated responses and semantic query embeddings
remain disabled until the key is configured.

Provider timeouts, rate limits, and response failures fall back to a complete
locally composed answer. Development requests can simulate a tool outage,
provider timeout, or rate limit through the API.

## Safety and deployment

- The API verifies same-origin requests and Supabase claims. Workspace
  membership and subscription access are enforced by the user's existing RLS
  policies; the service-role key is not used.
- Action routing distinguishes a request from an informational question: asks
  such as "Can I change my plan?" or "How do I cancel?" do not prepare actions.
- An explicit plan-change request requires a verified workspace owner, a
  read-only subscription lookup, and an active simulated contract status. The
  action tool prepares a non-persistent simulation only; it never changes the
  account.
- Explicit refund, cancellation, and billing-dispute requests go directly to
  human review without account lookups or an action tool. No account or contract
  is written.
- Passwords, authentication codes, payment details, and bank information are
  never requested; sensitive or unsupported requests are escalated, while
  ordinary ambiguity can be clarified conversationally.
- The API accepts only same-origin requests, verifies Supabase claims, and
  bounds request size and history in all environments.
- Before production use, add request rate limits, obtain Gemini data-retention
  approval, review support policies, and evaluate
  retrieval quality.
- Microphone input is browser-managed. Review browser permissions and speech
  provider behavior before using voice with sensitive information.

The customer policy Markdown files are curated snapshots of public-source
content, not live-synchronized data. Gemini API calls can incur usage charges;
review provider data-retention controls and retrieval quality before
production use.

Vercel builds include only the reviewed vector snapshot at
`deployment-data/support-agent-vectors.json`; local `.env*` files and
`.local-data/` are excluded from deployment uploads.

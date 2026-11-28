# Support agent implementation

## Request flow

`POST /api/support/agent` validates a bounded request and streams
Server-Sent Events. Each request runs identity verification, subscription and
contract checks, policy retrieval, a second grounding check, and (when
permitted) a simulated action. Tool progress, status updates, answer tokens,
retrieval traces, and final latency/token/cost metrics are streamed to the
browser. Aborting a request stops the stream; the browser retains chat/voice
history in memory for the active page session.

Browser voice uses the Web Speech `SpeechRecognition` and `SpeechSynthesis` APIs
when available. Speech recognition produces an editable transcript before it
is submitted. Voice and chat share the same in-memory conversation history.

## Grounding and tools

The bundled local policy index uses deterministic 384-dimensional hashed
vectors with lexical overlap. Tier-specific documents are filtered by the
verified sample tier. A second check requires both a policy score above the
configured confidence threshold and a matching query term. Sensitive, out of
scope, unverified, or low-confidence requests are escalated instead of
receiving unsupported claims.

Set `SUPPORT_AGENT_QDRANT_URL`, `SUPPORT_AGENT_QDRANT_API_KEY`, and optionally
`SUPPORT_AGENT_QDRANT_COLLECTION` to use Qdrant. Seed the sample policy set with
`npm run support:agent:seed-qdrant`. The bundled hash embeddings are only for
demonstration; production semantic retrieval requires a real embedding model
and retrieval evaluation. If Qdrant is unset or unavailable, the local index
is used and the observability trace reports that fallback.

## Optional OpenAI streaming

Set `SUPPORT_AGENT_OPENAI_API_KEY` and optionally
`SUPPORT_AGENT_OPENAI_MODEL` to enable streamed OpenAI Chat Completions. The
key must remain server-side and must not have a `NEXT_PUBLIC_` prefix. Requests
send the current message, recent in-memory conversation, retrieved policy
excerpts, and synthetic account tool results. Configure
`SUPPORT_AGENT_INPUT_USD_PER_MILLION` and
`SUPPORT_AGENT_OUTPUT_USD_PER_MILLION` with the selected model's rates to
estimate cost. Without pricing, the UI reports that cost is not configured.
Without an API key, the local grounded response is used at zero model cost.

Provider timeouts, rate limits, and response failures fall back to a complete
locally composed answer. The demo scenario selector can simulate a tool outage,
provider timeout, or rate limit.

## Safety and deployment

- Only fixed synthetic customer fixtures are accepted; account lookups do not
  run before identity verification.
- Refund, cancellation, and plan changes are human-review simulations only.
  No account or contract is written.
- Passwords, authentication codes, payment details, and bank information are
  never requested; sensitive or uncertain questions are escalated.
- The API accepts only same-origin requests, bounds request size/history, and
  is disabled when `NODE_ENV=production`.
- Add and verify a production authentication/authorization layer, rate limits,
  provider data-retention approval, reviewed support policies, and real
  embedding/retrieval evaluation before deploying beyond local development.
- Microphone input is browser-managed. Review browser permissions and speech
  provider behavior before using voice with sensitive information.

No hosted vector database, LLM key, or external deployment target is required.
The feature adds no external resource or billable service on its own.

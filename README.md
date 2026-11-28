# Customer Support AI Agent

A standalone Next.js demo for grounded customer support across streaming chat
and browser voice. It includes a policy retrieval layer, multi-step mock tools,
resilient local answers, and a live observability drawer.

## Run locally

Requirements: Node.js 20.9 or later and npm.

```sh
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The demo works without
provider credentials. To enable optional providers, copy `.env.example` to
`.env.local` (in PowerShell: `Copy-Item .env.example .env.local`) and set the
server-only values described in the guide.

## Validate

```sh
npm test
npm run typecheck
npm run build
```

See [docs/support-agent.md](docs/support-agent.md) for architecture, optional
Qdrant/OpenAI configuration, safety limits, and deployment requirements.

## Demo boundary

All customer records, policies, and account actions are synthetic. Simulated
actions never modify an account. The application deliberately disables its API
in production until an authentication layer is added; do not expose an
OpenAI-backed demo endpoint publicly without access control and rate limits.

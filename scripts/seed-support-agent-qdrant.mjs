import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  SUPPORT_POLICIES,
  VECTOR_DIMENSIONS,
  embedText,
} = require("../src/lib/support/agent-policies.js");

function collectionUuid(policyId) {
  const hash = createHash("sha256").update(policyId).digest("hex").slice(0, 32);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function getSettings() {
  const urlValue = process.env.SUPPORT_AGENT_QDRANT_URL?.trim();
  const apiKey = process.env.SUPPORT_AGENT_QDRANT_API_KEY?.trim();
  if (!urlValue || !apiKey) {
    throw new Error(
      "Set SUPPORT_AGENT_QDRANT_URL and SUPPORT_AGENT_QDRANT_API_KEY before seeding.",
    );
  }
  const url = new URL(urlValue);
  const isLocalHttp =
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !isLocalHttp) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "SUPPORT_AGENT_QDRANT_URL must be an HTTPS origin (HTTP is allowed only for localhost).",
    );
  }
  const collection =
    process.env.SUPPORT_AGENT_QDRANT_COLLECTION?.trim() ||
    "customer_support_policy";
  if (!/^[a-zA-Z0-9_-]{1,63}$/.test(collection)) {
    throw new Error("SUPPORT_AGENT_QDRANT_COLLECTION is invalid.");
  }
  const basePath = url.pathname.replace(/\/+$/, "");
  return { baseUrl: `${url.origin}${basePath}`, apiKey, collection };
}

async function qdrantRequest(settings, path, init = {}) {
  const response = await fetch(`${settings.baseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "api-key": settings.apiKey,
      ...init.headers,
    },
  });
  return response;
}

async function main() {
  const settings = getSettings();
  const collectionPath = `/collections/${settings.collection}`;
  const existing = await qdrantRequest(settings, collectionPath);
  if (existing.status === 404) {
    const created = await qdrantRequest(settings, collectionPath, {
      method: "PUT",
      body: JSON.stringify({
        vectors: { size: VECTOR_DIMENSIONS, distance: "Cosine" },
      }),
    });
    if (!created.ok) {
      throw new Error(`Qdrant collection creation failed (${created.status}).`);
    }
  } else if (!existing.ok) {
    throw new Error(`Qdrant collection lookup failed (${existing.status}).`);
  }

  const points = SUPPORT_POLICIES.map((policy) => ({
    id: collectionUuid(policy.id),
    vector: embedText(`${policy.title} ${policy.content}`),
    payload: {
      policyId: policy.id,
      title: policy.title,
      content: policy.content,
      summary: policy.summary,
      minTier: policy.minTier,
    },
  }));
  const response = await qdrantRequest(
    settings,
    `${collectionPath}/points?wait=true`,
    {
      method: "PUT",
      body: JSON.stringify({ points }),
    },
  );
  if (!response.ok) {
    throw new Error(`Qdrant policy upsert failed (${response.status}).`);
  }
  console.log(
    `Seeded ${points.length} synthetic support policies into the configured Qdrant collection.`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Qdrant seeding failed.");
  process.exitCode = 1;
});

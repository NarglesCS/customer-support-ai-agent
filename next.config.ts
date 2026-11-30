import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  agentRules: false,
  outputFileTracingIncludes: {
    "/api/support/agent": [
      path.join("deployment-data", "support-agent-vectors.json"),
    ],
  },
};

export default nextConfig;

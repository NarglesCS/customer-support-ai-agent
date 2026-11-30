import { createRequire } from "node:module";
import { readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd(), true);
const require = createRequire(import.meta.url);
const {
  chunkCustomerDocument,
  parseCustomerMarkdown,
} = require("../src/lib/support/agent-documents.js");
const { parseGeminiEmbeddings } = require("../src/lib/support/agent-rag.js");
const { getGeminiSettings } = require("../src/lib/support/agent-provider.js");
const { syncLocalVectorIndex } = require("../src/lib/support/agent-vector-store.js");

const EMBEDDING_DIMENSIONS = 1536;
const EMBEDDING_BATCH_SIZE = 64;
const CORPUS = "customer-facing-markdown";
const DEFAULT_SOURCE_DIR = path.resolve(
  process.cwd(),
  "knowledge-base",
  "customer-facing",
);

function parseArguments(args) {
  const options = { sourceDir: DEFAULT_SOURCE_DIR, dryRun: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--dry-run") {
      options.dryRun = true;
    } else if (argument === "--source") {
      const source = args[index + 1];
      if (!source || source.startsWith("--")) {
        throw new Error("--source requires a directory path.");
      }
      options.sourceDir = path.resolve(source);
      index += 1;
    } else if (argument === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

async function findMarkdownFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findMarkdownFiles(entryPath)));
    } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
      files.push(entryPath);
    }
  }
  return files.sort();
}

async function loadCorpus(sourceDirectory) {
  const root = await realpath(sourceDirectory);
  const files = await findMarkdownFiles(root);
  if (files.length === 0) {
    throw new Error(`No Markdown files found in ${sourceDirectory}.`);
  }

  const approvedFiles = [];
  const skippedFiles = [];
  const rows = [];
  for (const file of files) {
    const sourcePath = path.relative(root, file).split(path.sep).join("/");
    const markdown = await readFile(file, "utf8");
    const parsed = parseCustomerMarkdown(markdown, sourcePath);
    if (!parsed.eligible) {
      skippedFiles.push({ sourcePath, reason: parsed.reason });
      continue;
    }

    const chunks = chunkCustomerDocument(parsed.document);
    approvedFiles.push({
      sourcePath,
      title: parsed.document.title,
      chunkCount: chunks.length,
    });
    rows.push(
      ...chunks.map((chunk) => ({
        id: chunk.id,
        title: chunk.title,
        content: chunk.content,
        summary: chunk.summary,
        min_tier: "Any",
        audience: "customer",
        corpus: CORPUS,
        source_path: chunk.sourcePath,
        source_url: chunk.sourceUrl,
        module: chunk.module,
        content_hash: chunk.contentHash,
        chunk_index: chunk.chunkIndex,
      })),
    );
  }
  return { approvedFiles, files, rows, skippedFiles };
}

function getSettings() {
  const geminiSettings = getGeminiSettings();
  if (!geminiSettings) {
    throw new Error(
      "Set SUPPORT_AGENT_GEMINI_API_KEY before ingestion.",
    );
  }

  const configuredIndexPath =
    process.env.SUPPORT_AGENT_LOCAL_INDEX_PATH?.trim() ||
    path.join(".local-data", "support-agent-vectors.json");
  return {
    indexPath: path.resolve(process.cwd(), configuredIndexPath),
    geminiSettings,
  };
}

async function createEmbeddings(rows, settings) {
  const { geminiSettings } = settings;
  const embeddings = [];
  for (let offset = 0; offset < rows.length; offset += EMBEDDING_BATCH_SIZE) {
    const batch = rows.slice(offset, offset + EMBEDDING_BATCH_SIZE);
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiSettings.embeddingModel)}:batchEmbedContents`,
      {
        method: "POST",
        headers: {
          "x-goog-api-key": geminiSettings.apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requests: batch.map((row) => ({
            model: `models/${geminiSettings.embeddingModel}`,
            content: {
              parts: [
                {
                  text: `title: ${row.title} | text: ${row.content}`,
                },
              ],
            },
            taskType: "RETRIEVAL_DOCUMENT",
            outputDimensionality: EMBEDDING_DIMENSIONS,
          })),
        }),
      },
    );
    if (!response.ok) {
      throw new Error(
        `Gemini embeddings request failed (${response.status}).`,
      );
    }

    const body = await response.json();
    embeddings.push(...parseGeminiEmbeddings(body, batch.length));
  }
  return embeddings;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      "Usage: npm run support:agent:ingest [-- --source <directory>] [--dry-run]",
    );
    return;
  }

  const corpus = await loadCorpus(options.sourceDir);
  console.log(`Source directory: ${options.sourceDir}`);
  console.log(
    `Markdown files: ${corpus.files.length}; approved customer files: ${corpus.approvedFiles.length}; skipped: ${corpus.skippedFiles.length}; chunks: ${corpus.rows.length}.`,
  );
  for (const file of corpus.approvedFiles) {
    console.log(`  ${file.sourcePath}: ${file.title} (${file.chunkCount} chunks)`);
  }
  for (const file of corpus.skippedFiles) {
    console.log(`  skipped ${file.sourcePath}: ${file.reason}`);
  }
  if (options.dryRun) {
    console.log("Dry run complete; no API requests were made.");
    return;
  }

  const settings = getSettings();
  const embeddings = await createEmbeddings(corpus.rows, settings);
  const rows = corpus.rows.map((row, index) => ({
    ...row,
    embedding: embeddings[index],
  }));
  const { removedCount } = await syncLocalVectorIndex(settings.indexPath, {
    corpus: CORPUS,
    embeddingModel: settings.geminiSettings.embeddingModel,
    documents: rows,
  });
  console.log(
    `Synced ${rows.length} customer-facing chunks to the local vector index at ${settings.indexPath}; removed ${removedCount} stale chunks.`,
  );
}

main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : "Markdown ingestion failed.",
  );
  process.exitCode = 1;
});

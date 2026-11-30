"use strict";

const { createHash } = require("node:crypto");

const DEFAULT_MAX_WORDS = 360;
const DEFAULT_OVERLAP_WORDS = 60;

function parseCustomerMarkdown(markdown, sourcePath) {
  const opening = typeof markdown === "string" && /^---\r?\n/.exec(markdown);
  if (!opening) {
    return { eligible: false, reason: "missing_frontmatter" };
  }

  const end = markdown.indexOf("\n---", opening[0].length);
  if (end < 0) {
    throw new Error("Markdown frontmatter is missing its closing delimiter.");
  }

  const metadata = {};
  for (const line of markdown.slice(opening[0].length, end).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([a-z][a-z0-9_-]*):\s*(.*?)\s*$/i.exec(line);
    if (!match || Object.hasOwn(metadata, match[1])) {
      throw new Error("Markdown frontmatter must contain unique scalar fields.");
    }
    metadata[match[1]] = unquote(match[2]);
  }

  if (metadata.audience !== "customer" || metadata.status !== "published") {
    return { eligible: false, reason: "not_published_customer_content" };
  }

  const title = metadata.title?.trim();
  const content = markdown.slice(end + 4).trim();
  const sourceUrl = metadata.source_url?.trim() || null;
  const module = metadata.module?.trim() || "general";
  if (!title || !content || !sourcePath) {
    throw new Error(
      "Published customer Markdown requires a title, body, and relative source path.",
    );
  }
  if (sourceUrl && !isSafeSourceUrl(sourceUrl)) {
    throw new Error("Published customer Markdown source_url must use HTTPS.");
  }

  return {
    eligible: true,
    document: {
      title,
      content,
      sourcePath,
      sourceUrl,
      module,
    },
  };
}

function chunkCustomerDocument(
  document,
  { maxWords = DEFAULT_MAX_WORDS, overlapWords = DEFAULT_OVERLAP_WORDS } = {},
) {
  if (
    !Number.isInteger(maxWords) ||
    maxWords < 1 ||
    !Number.isInteger(overlapWords) ||
    overlapWords < 0 ||
    overlapWords >= maxWords
  ) {
    throw new Error("Markdown chunk size and overlap are invalid.");
  }

  const sections = splitAtHeadings(document.content);
  const chunks = [];
  for (const section of sections) {
    const words = section.trim().split(/\s+/).filter(Boolean);
    for (let offset = 0; offset < words.length; ) {
      const content = words.slice(offset, offset + maxWords).join(" ");
      const chunkIndex = chunks.length;
      chunks.push({
        id: stableChunkId(document.sourcePath, chunkIndex),
        title: document.title,
        content,
        summary: content.replace(/\s+/g, " ").slice(0, 320),
        sourcePath: document.sourcePath,
        sourceUrl: document.sourceUrl,
        module: document.module,
        chunkIndex,
        contentHash: createHash("sha256")
          .update(`${document.title}\n${content}`)
          .digest("hex"),
      });
      if (offset + maxWords >= words.length) break;
      offset += maxWords - overlapWords;
    }
  }
  return chunks;
}

function splitAtHeadings(markdown) {
  const sections = [];
  let current = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line) && current.length > 0) {
      sections.push(current.join("\n").trim());
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) sections.push(current.join("\n").trim());
  return sections.filter(Boolean);
}

function stableChunkId(sourcePath, chunkIndex) {
  return createHash("sha256")
    .update(`customer-facing-markdown\n${sourcePath}\n${chunkIndex}`)
    .digest("hex");
}

function unquote(value) {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      throw new Error("Markdown frontmatter contains invalid quoted text.");
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}

function isSafeSourceUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

module.exports = {
  chunkCustomerDocument,
  parseCustomerMarkdown,
};

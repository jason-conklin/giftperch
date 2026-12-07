#!/usr/bin/env node
/**
 * Serves supabase/templates/preview on http://localhost:4411 for reviewing the
 * auth email designs in a browser. Read-only, local only, no dependencies.
 *
 *   node scripts/build-auth-email-templates.mjs && node scripts/preview-auth-email-templates.mjs
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "templates", "preview");
const PORT = Number(process.env.PORT) || 4411;

createServer(async (req, res) => {
  const name = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname).replace(/^\/+/, "") || "index.html";
  const file = path.resolve(ROOT, name);
  if (!file.startsWith(ROOT + path.sep) || !file.endsWith(".html")) {
    res.writeHead(404).end("Not found");
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Auth email previews: http://localhost:${PORT}/`));

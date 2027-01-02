const OWNER_ID = "primary";
export const MAX_MEMORIES = 200;
export const MAX_MEMORY_CHARS = 300;
export const MAX_MEMORY_ID_CHARS = 100;
export const MAX_IMPORT_MEMORIES = MAX_MEMORIES;

const UI_CATEGORIES = new Set(["personal", "preferences", "work", "goals", "general"]);
const D1_CATEGORIES = new Set(["preference", "personal_context", "project", "goal", "decision", "knowledge"]);
const UI_TO_D1_CATEGORY = {
  personal: "personal_context",
  preferences: "preference",
  work: "project",
  goals: "goal",
  general: "knowledge"
};
const D1_TO_UI_CATEGORY = {
  personal_context: "personal",
  preference: "preferences",
  project: "work",
  goal: "goals",
  decision: "general",
  knowledge: "general"
};

function newId() {
  return crypto.randomUUID();
}

export function canonicalMemoryText(value) {
  return typeof value === "string" ? value.toLocaleLowerCase().replace(/\s+/g, " ").trim() : "";
}

export function sanitizeMemoryText(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, MAX_MEMORY_CHARS);
}

export function cleanMemoryId(value) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!id || id.length > MAX_MEMORY_ID_CHARS) return "";
  return /^[A-Za-z0-9._:-]+$/.test(id) ? id : "";
}

export function toD1Category(value) {
  if (D1_CATEGORIES.has(value)) return value;
  if (UI_TO_D1_CATEGORY[value]) return UI_TO_D1_CATEGORY[value];
  return "knowledge";
}

export function toUiCategory(d1Category, metadata) {
  const uiCategory = typeof metadata?.uiCategory === "string" ? metadata.uiCategory : "";
  if (UI_CATEGORIES.has(uiCategory)) return uiCategory;
  return D1_TO_UI_CATEGORY[d1Category] || "general";
}

export async function memoryCanonicalHash(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalMemoryText(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseMetadata(value) {
  try {
    const parsed = JSON.parse(typeof value === "string" ? value : "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function createdAtMs(row, metadata) {
  if (Number.isFinite(metadata?.createdAt)) return Number(metadata.createdAt);
  const parsed = Date.parse(String(row?.created_at || "").replace(" ", "T"));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export function publicMemory(row) {
  const metadata = parseMetadata(row?.metadata_json);
  const text = sanitizeMemoryText(row?.content);
  if (!text) return null;
  return {
    id: String(row.id),
    text,
    category: toUiCategory(row.category, metadata),
    pinned: Number(row.pinned) === 1,
    createdAt: createdAtMs(row, metadata)
  };
}

export function cleanMemoryInput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    if (typeof value === "string") {
      const text = sanitizeMemoryText(value);
      return text ? { id: "", text, category: "general", pinned: false, createdAt: Date.now() } : null;
    }
    return null;
  }
  const text = sanitizeMemoryText(typeof value.text === "string" ? value.text : value.content);
  if (!text) return null;
  const category = UI_CATEGORIES.has(value.category) ? value.category : (
    D1_CATEGORIES.has(value.category) ? toUiCategory(value.category, { uiCategory: "" }) : "general"
  );
  return {
    id: cleanMemoryId(value.id),
    text,
    category: UI_CATEGORIES.has(category) ? category : "general",
    pinned: value.pinned === true,
    createdAt: Number.isFinite(Number(value.createdAt)) ? Number(value.createdAt) : Date.now()
  };
}

export function cleanMemoryBatch(value) {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set();
  const seenText = new Set();
  const cleaned = [];
  for (const item of value.slice(-MAX_IMPORT_MEMORIES)) {
    const memory = cleanMemoryInput(item);
    if (!memory) continue;
    const canonical = canonicalMemoryText(memory.text);
    if (seenText.has(canonical)) continue;
    if (memory.id && seenIds.has(memory.id)) continue;
    seenText.add(canonical);
    if (memory.id) seenIds.add(memory.id);
    cleaned.push(memory);
  }
  return cleaned;
}

export function boundMemoryReadLimit(value) {
  if (value === null || value === undefined || value === "") return MAX_MEMORIES;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return MAX_MEMORIES;
  return Math.max(1, Math.min(MAX_MEMORIES, Math.trunc(parsed)));
}

async function runBatch(db, statements) {
  if (!statements.length) return [];
  if (typeof db.batch === "function") return db.batch(statements);
  const results = [];
  for (const statement of statements) results.push(await statement.run());
  return results;
}

function metadataJson(memory) {
  return JSON.stringify({
    uiCategory: memory.category,
    createdAt: memory.createdAt
  });
}

function createdAtSql(memory) {
  const date = new Date(memory.createdAt);
  if (!Number.isFinite(date.getTime())) return new Date().toISOString();
  return date.toISOString();
}

export async function countMemories(db) {
  const row = await db.prepare(
    "SELECT COUNT(*) AS total FROM memories WHERE owner_id = ? AND deleted_at IS NULL"
  ).bind(OWNER_ID).first();
  return Number(row?.total || 0);
}

export async function listMemories(db, limit = MAX_MEMORIES) {
  const bounded = boundMemoryReadLimit(limit);
  const result = await db.prepare(
    `SELECT id, category, content, pinned, metadata_json, created_at, updated_at
     FROM memories
     WHERE owner_id = ? AND deleted_at IS NULL
     ORDER BY pinned DESC, updated_at DESC, created_at DESC
     LIMIT ?`
  ).bind(OWNER_ID, bounded).all();
  const rows = Array.isArray(result?.results) ? result.results : [];
  return rows.map(publicMemory).filter(Boolean);
}

async function loadActiveMemoryIndex(db) {
  const result = await db.prepare(
    `SELECT id, canonical_hash FROM memories
     WHERE owner_id = ? AND deleted_at IS NULL
     LIMIT ?`
  ).bind(OWNER_ID, MAX_MEMORIES).all();
  const rows = Array.isArray(result?.results) ? result.results : [];
  const byId = new Map();
  const byHash = new Map();
  for (const row of rows) {
    const id = typeof row?.id === "string" ? row.id : String(row?.id || "");
    if (!id) continue;
    const hash = typeof row?.canonical_hash === "string" ? row.canonical_hash : "";
    const entry = { id };
    byId.set(id, entry);
    if (hash) byHash.set(hash, entry);
  }
  return { byId, byHash, count: byId.size };
}

function insertStatement(db, memory, hash) {
  return db.prepare(
    `INSERT INTO memories
      (id, owner_id, category, content, canonical_hash, confidence, fact_status, source, tags_json, metadata_json, pinned, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1.0, 'confirmed', 'user', '[]', ?, ?, ?, CURRENT_TIMESTAMP)`
  ).bind(
    memory.id,
    OWNER_ID,
    toD1Category(memory.category),
    memory.text,
    hash,
    metadataJson(memory),
    memory.pinned ? 1 : 0,
    createdAtSql(memory)
  );
}

function updateStatement(db, id, memory, hash) {
  return db.prepare(
    `UPDATE memories
     SET category = ?, content = ?, canonical_hash = ?, metadata_json = ?, pinned = ?, updated_at = CURRENT_TIMESTAMP, deleted_at = NULL
     WHERE id = ? AND owner_id = ?`
  ).bind(
    toD1Category(memory.category),
    memory.text,
    hash,
    metadataJson(memory),
    memory.pinned ? 1 : 0,
    id,
    OWNER_ID
  );
}

export async function upsertMemories(db, input, { allowExistingVault = true } = {}) {
  const batch = Array.isArray(input) ? cleanMemoryBatch(input) : [cleanMemoryInput(input)].filter(Boolean);
  if (!batch.length) {
    const error = new Error("A memory needs text.");
    error.status = 400;
    throw error;
  }

  const existing = await loadActiveMemoryIndex(db);
  const existingCount = existing.count;
  if (!allowExistingVault && existingCount > 0) {
    return { imported: false, memories: await listMemories(db) };
  }

  const statements = [];
  const pendingIds = new Map();
  const pendingHashes = new Map();
  let nextCount = existingCount;

  for (const item of batch) {
    const memory = { ...item, id: item.id || newId() };
    const hash = await memoryCanonicalHash(memory.text);
    const existingById = pendingIds.get(memory.id) || existing.byId.get(memory.id);
    const existingByHash = pendingHashes.get(hash) || existing.byHash.get(hash);

    if (existingById) {
      if (existingByHash && existingByHash.id !== existingById.id) {
        const error = new Error("That memory is already saved.");
        error.status = 409;
        throw error;
      }
      statements.push(updateStatement(db, existingById.id, memory, hash));
      pendingIds.set(existingById.id, { id: existingById.id });
      pendingHashes.set(hash, { id: existingById.id });
      continue;
    }

    if (existingByHash) {
      statements.push(updateStatement(db, existingByHash.id, { ...memory, id: existingByHash.id }, hash));
      pendingIds.set(existingByHash.id, { id: existingByHash.id });
      pendingHashes.set(hash, { id: existingByHash.id });
      continue;
    }

    if (nextCount >= MAX_MEMORIES) {
      const error = new Error("The memory vault is full.");
      error.status = 409;
      throw error;
    }
    statements.push(insertStatement(db, memory, hash));
    pendingIds.set(memory.id, { id: memory.id });
    pendingHashes.set(hash, { id: memory.id });
    nextCount += 1;
  }

  await runBatch(db, statements);
  return {
    imported: existingCount === 0 && batch.length > 0,
    saved: batch.length,
    memories: await listMemories(db)
  };
}

export async function deleteMemory(db, id) {
  const memoryId = cleanMemoryId(id);
  if (!memoryId) {
    const error = new Error("A valid memory id is required.");
    error.status = 400;
    throw error;
  }
  await db.prepare(
    "DELETE FROM memories WHERE id = ? AND owner_id = ?"
  ).bind(memoryId, OWNER_ID).run();
  return { memories: await listMemories(db) };
}

export async function clearMemories(db) {
  await db.prepare(
    "DELETE FROM memories WHERE owner_id = ?"
  ).bind(OWNER_ID).run();
  return { memories: await listMemories(db) };
}

export async function mergeMemories(db, input) {
  if (!Array.isArray(input)) {
    return {
      merged: false,
      saved: 0,
      memories: await listMemories(db)
    };
  }
  const batch = cleanMemoryBatch(input);
  if (!batch.length) {
    return {
      merged: true,
      saved: 0,
      memories: await listMemories(db)
    };
  }
  const result = await upsertMemories(db, batch, { allowExistingVault: true });
  return {
    merged: true,
    saved: result.saved,
    memories: result.memories
  };
}

export async function replaceMemories(db, input) {
  if (!Array.isArray(input)) {
    return {
      replaced: false,
      saved: 0,
      memories: await listMemories(db)
    };
  }
  const batch = cleanMemoryBatch(input);
  const statements = [
    db.prepare("DELETE FROM memories WHERE owner_id = ?").bind(OWNER_ID)
  ];
  for (const item of batch) {
    const memory = { ...item, id: item.id || newId() };
    const hash = await memoryCanonicalHash(memory.text);
    statements.push(insertStatement(db, memory, hash));
  }
  await runBatch(db, statements);
  return {
    replaced: true,
    saved: batch.length,
    memories: await listMemories(db)
  };
}

export { OWNER_ID };

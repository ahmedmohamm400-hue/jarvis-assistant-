const OWNER_ID = "primary";
export const DEFAULT_CONVERSATION_ID = "primary-default";
export const MAX_STORED_MESSAGES = 200;
export const MAX_READ_MESSAGES = 100;
const MAX_USER_CHARS = 4_000;
const MAX_ASSISTANT_CHARS = 12_000;
const MAX_IMPORT_MESSAGES = 16;

function newId() {
  return crypto.randomUUID();
}

function clipContent(role, value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "";
  const limit = role === "assistant" ? MAX_ASSISTANT_CHARS : MAX_USER_CHARS;
  return text.slice(0, limit);
}

function httpsSourceUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) return parsed.href;
  } catch { /* discard malformed source URLs */ }
  return "";
}

function cleanSources(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 6).flatMap((item) => {
    const title = typeof item?.title === "string" ? item.title.trim().slice(0, 180) : "";
    const url = httpsSourceUrl(item?.url);
    if (!url) return [];
    return [{ title: title || "Source", url }];
  });
}

export function cleanHistoryMessages(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(-MAX_IMPORT_MESSAGES).flatMap((item) => {
    if (!item || (item.role !== "user" && item.role !== "assistant")) return [];
    const content = clipContent(item.role, item.content);
    return content ? [{ role: item.role, content }] : [];
  });
}

export function boundReadLimit(value) {
  if (value === null || value === undefined || value === "") return MAX_READ_MESSAGES;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return MAX_READ_MESSAGES;
  return Math.max(1, Math.min(MAX_READ_MESSAGES, Math.trunc(parsed)));
}

function parseSources(value) {
  try {
    return cleanSources(JSON.parse(typeof value === "string" ? value : "[]"));
  } catch {
    return [];
  }
}

function publicMessage(row) {
  return {
    id: String(row.id),
    role: row.role,
    content: String(row.content || ""),
    createdAt: row.created_at || null,
    sources: parseSources(row.source_refs_json)
  };
}

function conversationInsertStatement(db) {
  return db.prepare(
    "INSERT OR IGNORE INTO conversations (id, owner_id, title) VALUES (?, ?, ?)"
  ).bind(DEFAULT_CONVERSATION_ID, OWNER_ID, "J.A.R.V.I.S. conversation");
}

function messageInsertStatement(db, { role, content, clientMessageId, sources = [] }) {
  return db.prepare(
    `INSERT OR IGNORE INTO conversation_messages
      (id, conversation_id, owner_id, client_message_id, role, content, source_refs_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    newId(),
    DEFAULT_CONVERSATION_ID,
    OWNER_ID,
    clientMessageId,
    role,
    content,
    JSON.stringify(cleanSources(sources))
  );
}

function touchConversationStatement(db) {
  return db.prepare(
    "UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
  ).bind(DEFAULT_CONVERSATION_ID, OWNER_ID);
}

function pruneConversationStatement(db) {
  return db.prepare(
    `DELETE FROM conversation_messages
     WHERE conversation_id = ? AND owner_id = ? AND id NOT IN (
       SELECT id FROM (
         SELECT id FROM conversation_messages
         WHERE conversation_id = ? AND owner_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?
       )
     )`
  ).bind(
    DEFAULT_CONVERSATION_ID, OWNER_ID,
    DEFAULT_CONVERSATION_ID, OWNER_ID,
    MAX_STORED_MESSAGES
  );
}

async function runBatch(db, statements) {
  if (!statements.length) return [];
  if (typeof db.batch === "function") return db.batch(statements);
  const results = [];
  for (const statement of statements) results.push(await statement.run());
  return results;
}

export async function ensureConversation(db) {
  const existing = await db.prepare(
    "SELECT id FROM conversations WHERE id = ? AND owner_id = ?"
  ).bind(DEFAULT_CONVERSATION_ID, OWNER_ID).first();
  if (existing?.id) return existing.id;
  await conversationInsertStatement(db).run();
  return DEFAULT_CONVERSATION_ID;
}

export async function countConversationMessages(db) {
  await ensureConversation(db);
  const row = await db.prepare(
    "SELECT COUNT(*) AS total FROM conversation_messages WHERE conversation_id = ? AND owner_id = ?"
  ).bind(DEFAULT_CONVERSATION_ID, OWNER_ID).first();
  return Number(row?.total || 0);
}

export async function listConversationMessages(db, limit = MAX_READ_MESSAGES) {
  await ensureConversation(db);
  const bounded = boundReadLimit(limit);
  const result = await db.prepare(
    `SELECT id, role, content, source_refs_json, created_at
     FROM conversation_messages
     WHERE conversation_id = ? AND owner_id = ? AND role IN ('user', 'assistant')
     ORDER BY created_at DESC, rowid DESC
     LIMIT ?`
  ).bind(DEFAULT_CONVERSATION_ID, OWNER_ID, bounded).all();
  const rows = Array.isArray(result?.results) ? result.results : [];
  return rows.reverse().map(publicMessage);
}

export async function saveChatTurn(db, { userMessage, assistantReply, sources = [] } = {}) {
  const userContent = clipContent("user", userMessage);
  const assistantContent = clipContent("assistant", assistantReply);
  if (!userContent || !assistantContent) {
    throw new Error("A completed chat turn needs both a user message and an assistant reply.");
  }
  const turnId = newId();
  await runBatch(db, [
    conversationInsertStatement(db),
    messageInsertStatement(db, {
      role: "user",
      content: userContent,
      clientMessageId: `turn:${turnId}:user`
    }),
    messageInsertStatement(db, {
      role: "assistant",
      content: assistantContent,
      clientMessageId: `turn:${turnId}:assistant`,
      sources
    }),
    touchConversationStatement(db),
    pruneConversationStatement(db)
  ]);
}

export async function importLocalHistory(db, messages) {
  const cleaned = cleanHistoryMessages(messages);
  const existing = await countConversationMessages(db);
  if (existing > 0) {
    return { imported: false, messages: await listConversationMessages(db) };
  }
  const statements = [conversationInsertStatement(db)];
  for (const [index, item] of cleaned.entries()) {
    statements.push(messageInsertStatement(db, {
      role: item.role,
      content: item.content,
      clientMessageId: `import:${index}:${item.role}`
    }));
  }
  if (cleaned.length) statements.push(touchConversationStatement(db));
  await runBatch(db, statements);
  return { imported: cleaned.length > 0, messages: await listConversationMessages(db) };
}

export async function clearConversationHistory(db) {
  await ensureConversation(db);
  await db.prepare(
    "DELETE FROM conversation_messages WHERE conversation_id = ? AND owner_id = ?"
  ).bind(DEFAULT_CONVERSATION_ID, OWNER_ID).run();
  await touchConversationStatement(db).run();
}

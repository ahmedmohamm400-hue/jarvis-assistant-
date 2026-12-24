function currentWindowId(date = new Date()) {
  return date.toISOString().slice(0, 16);
}

function minutesAgoIso(minutes) {
  return new Date(Date.now() - minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ');
}

export function createD1Mock({ fail = false, failHistoryWrites = false } = {}) {
  const rateLimits = new Map();
  const authAttempts = [];
  const auditEvents = [];
  const conversations = new Map();
  const messages = [];
  let rowid = 0;
  let chain = Promise.resolve();

  const enqueue = (work) => {
    const run = chain.then(work, work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };

  const isHistoryStatement = (statement) =>
    statement.includes('conversations') || statement.includes('conversation_messages');

  return {
    authAttempts,
    rateLimits,
    auditEvents,
    conversations,
    messages,
    prepare(sql) {
      const statement = String(sql);
      let bound = [];
      const api = {
        bind(...args) {
          bound = args;
          return api;
        },
        first() {
          return enqueue(async () => {
            if (fail) throw new Error('d1 unavailable');
            if (failHistoryWrites && isHistoryStatement(statement)) throw new Error('d1 history unavailable');
            if (statement.includes('INSERT INTO rate_limits')) {
              const key = bound[0];
              const windowId = currentWindowId();
              const existing = rateLimits.get(key);
              const requestCount = existing && existing.window_id === windowId ? existing.request_count + 1 : 1;
              rateLimits.set(key, { window_id: windowId, request_count: requestCount });
              return { request_count: requestCount };
            }
            if (statement.includes('FROM auth_attempts') && statement.includes('succeeded = 0')) {
              const ipHash = bound[0];
              const cutoff = minutesAgoIso(15);
              const total = authAttempts.filter((row) => row.ip_hash === ipHash && row.succeeded === 0 && row.attempted_at >= cutoff).length;
              return { total };
            }
            if (statement.includes('FROM auth_attempts') && statement.includes('succeeded = 1')) {
              const ipHash = bound[0];
              const cutoff = minutesAgoIso(10);
              const total = authAttempts.filter((row) => row.ip_hash === ipHash && row.succeeded === 1 && row.attempted_at >= cutoff).length;
              return { total };
            }
            if (statement.includes('COUNT(*) AS total FROM auth_attempts')) {
              const ipHash = bound[0];
              const total = authAttempts.filter((row) => row.ip_hash === ipHash).length;
              return { total };
            }
            if (statement.includes('FROM conversations')) {
              const [id, ownerId] = bound;
              const row = conversations.get(id);
              return row && row.owner_id === ownerId ? { id: row.id } : null;
            }
            if (statement.includes('COUNT(*) AS total FROM conversation_messages')) {
              const [conversationId, ownerId] = bound;
              return {
                total: messages.filter((item) => item.conversation_id === conversationId && item.owner_id === ownerId).length
              };
            }
            return null;
          });
        },
        all() {
          return enqueue(async () => {
            if (fail) throw new Error('d1 unavailable');
            if (failHistoryWrites && isHistoryStatement(statement)) throw new Error('d1 history unavailable');
            if (statement.includes('FROM conversation_messages')) {
              const [conversationId, ownerId, limit] = bound;
              const rows = messages
                .filter((item) => item.conversation_id === conversationId && item.owner_id === ownerId
                  && (item.role === 'user' || item.role === 'assistant'))
                .sort((left, right) => right.rowid - left.rowid)
                .slice(0, Number(limit) || messages.length)
                .map(({ rowid: _rowid, ...item }) => item);
              return { results: rows };
            }
            return { results: [] };
          });
        },
        run() {
          return enqueue(async () => {
            if (fail) throw new Error('d1 unavailable');
            if (failHistoryWrites && isHistoryStatement(statement)) throw new Error('d1 history unavailable');
            if (statement.includes('INSERT INTO auth_attempts')) {
              authAttempts.push({
                ip_hash: bound[0],
                succeeded: Number(bound[1]),
                attempted_at: new Date().toISOString().slice(0, 19).replace('T', ' ')
              });
            }
            if (statement.includes('DELETE FROM auth_attempts')) {
              const ipHash = bound[0];
              const cutoff = minutesAgoIso(24 * 60);
              for (let index = authAttempts.length - 1; index >= 0; index -= 1) {
                const row = authAttempts[index];
                if ((!ipHash || row.ip_hash === ipHash) && row.attempted_at < cutoff) authAttempts.splice(index, 1);
              }
            }
            if (statement.includes('INSERT INTO tool_audit_events')) {
              auditEvents.push({ id: bound[0], summary: bound[1] });
            }
            if (statement.includes('INSERT OR IGNORE INTO conversations')) {
              const [id, ownerId, title] = bound;
              if (!conversations.has(id)) conversations.set(id, { id, owner_id: ownerId, title });
            }
            if (statement.includes('INSERT OR IGNORE INTO conversation_messages')) {
              const [id, conversationId, ownerId, clientMessageId, role, content, sourceRefs] = bound;
              const duplicate = clientMessageId
                && messages.some((item) => item.owner_id === ownerId && item.client_message_id === clientMessageId);
              if (!duplicate) {
                rowid += 1;
                messages.push({
                  id,
                  conversation_id: conversationId,
                  owner_id: ownerId,
                  client_message_id: clientMessageId,
                  role,
                  content,
                  source_refs_json: sourceRefs,
                  created_at: `2026-12-23T00:00:${String(rowid).padStart(2, '0')}.000Z`,
                  rowid
                });
              }
            }
            if (statement.startsWith('UPDATE conversations SET updated_at')) {
              return { success: true };
            }
            if (statement.includes('DELETE FROM conversation_messages') && statement.includes('id NOT IN')) {
              const keep = new Set(
                messages
                  .filter((item) => item.conversation_id === bound[2] && item.owner_id === bound[3])
                  .sort((left, right) => right.rowid - left.rowid)
                  .slice(0, Number(bound[4]) || 0)
                  .map((item) => item.id)
              );
              for (let index = messages.length - 1; index >= 0; index -= 1) {
                const item = messages[index];
                if (item.conversation_id === bound[0] && item.owner_id === bound[1] && !keep.has(item.id)) {
                  messages.splice(index, 1);
                }
              }
            }
            if (statement.startsWith('DELETE FROM conversation_messages WHERE conversation_id = ? AND owner_id = ?')
              && !statement.includes('id NOT IN')) {
              const [conversationId, ownerId] = bound;
              for (let index = messages.length - 1; index >= 0; index -= 1) {
                const item = messages[index];
                if (item.conversation_id === conversationId && item.owner_id === ownerId) messages.splice(index, 1);
              }
            }
            return { success: true };
          });
        }
      };
      return api;
    }
  };
}

export function createMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    get length() { return data.size; },
    key(index) { return [...data.keys()][index] ?? null; },
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(String(key), String(value)); },
    removeItem(key) { data.delete(key); }
  };
}

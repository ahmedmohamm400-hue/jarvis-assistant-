function currentWindowId(date = new Date()) {
  return date.toISOString().slice(0, 16);
}

function sqliteNow(date = new Date()) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function minutesAgoIso(minutes) {
  return sqliteNow(new Date(Date.now() - minutes * 60_000));
}

export function createD1Mock({ fail = false, failHistoryWrites = false, failMemoryWrites = false, failPrune = false } = {}) {
  const rateLimits = new Map();
  const authAttempts = [];
  const auditEvents = [];
  const conversations = new Map();
  const messages = [];
  const memories = [];
  let rowid = 0;
  let memoryRowid = 0;
  let authRowid = 0;
  let chain = Promise.resolve();
  let batchCalls = 0;

  const enqueue = (work) => {
    const run = chain.then(work, work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };

  const isHistoryStatement = (statement) =>
    statement.includes('conversations') || statement.includes('conversation_messages');

  const isMemoryStatement = (statement) =>
    statement.includes('FROM memories')
    || statement.includes('INTO memories')
    || statement.includes('UPDATE memories')
    || statement.includes('DELETE FROM memories');

  const nextAuthRowid = () => {
    const maxExisting = authAttempts.reduce((max, row) => Math.max(max, Number(row.rowid) || 0), 0);
    authRowid = Math.max(authRowid, maxExisting) + 1;
    return authRowid;
  };

  const runResult = (changes = 0, lastRowId = authRowid) => ({
    success: true,
    meta: { changes, last_row_id: lastRowId }
  });

  const executeRun = (statement, bound) => {
    if (fail) throw new Error('d1 unavailable');
    if (failHistoryWrites && isHistoryStatement(statement)) throw new Error('d1 history unavailable');
    if (failMemoryWrites && isMemoryStatement(statement)) throw new Error('d1 memories unavailable');
    if (statement.includes('INSERT INTO auth_attempts')) {
      if (statement.includes('SELECT')) {
        const [ipHash, attemptedAt, checkKey, cutoff, cap] = bound;
        const total = authAttempts.filter((row) => (
          row.ip_hash === checkKey && row.succeeded === 1 && row.attempted_at >= cutoff
        )).length;
        if (total >= Number(cap)) return runResult(0);
        const rowid = nextAuthRowid();
        authAttempts.push({
          rowid,
          ip_hash: ipHash,
          succeeded: 1,
          attempted_at: attemptedAt
        });
        return runResult(1, rowid);
      }
      const rowid = nextAuthRowid();
      authAttempts.push({
        rowid,
        ip_hash: bound[0],
        succeeded: Number(bound[1]),
        attempted_at: sqliteNow()
      });
      return runResult(1, rowid);
    }
    if (statement.includes('DELETE FROM auth_attempts')) {
      if (statement.includes('WHERE rowid = ?')) {
        const rowid = Number(bound[0]);
        const before = authAttempts.length;
        for (let index = authAttempts.length - 1; index >= 0; index -= 1) {
          if (authAttempts[index].rowid === rowid) authAttempts.splice(index, 1);
        }
        return runResult(before - authAttempts.length);
      }
      if (statement.includes('attempted_at = ?')) {
        const [ipHash, attemptedAt] = bound;
        const before = authAttempts.length;
        for (let index = authAttempts.length - 1; index >= 0; index -= 1) {
          const row = authAttempts[index];
          if (row.ip_hash === ipHash && row.attempted_at === attemptedAt && row.succeeded === 1) {
            authAttempts.splice(index, 1);
          }
        }
        return runResult(before - authAttempts.length);
      }
      const cutoff = minutesAgoIso(24 * 60);
      const before = authAttempts.length;
      if (statement.includes('ip_hash')) {
        const ipHash = bound[0];
        for (let index = authAttempts.length - 1; index >= 0; index -= 1) {
          const row = authAttempts[index];
          if (row.ip_hash === ipHash && row.attempted_at < cutoff) authAttempts.splice(index, 1);
        }
      } else {
        const limit = Math.max(0, Number(bound[0]) || 0);
        const expired = authAttempts
          .filter((row) => row.attempted_at < cutoff)
          .sort((left, right) => left.rowid - right.rowid)
          .slice(0, limit);
        const expiredIds = new Set(expired.map((row) => row.rowid));
        for (let index = authAttempts.length - 1; index >= 0; index -= 1) {
          if (expiredIds.has(authAttempts[index].rowid)) authAttempts.splice(index, 1);
        }
      }
      return runResult(before - authAttempts.length);
    }
    if (statement.includes('DELETE FROM rate_limits')) {
      const cutoff = minutesAgoIso(60);
      const limit = Math.max(0, Number(bound[0]) || 0);
      const expiredKeys = [...rateLimits.entries()]
        .filter(([, row]) => String(row.updated_at || '') < cutoff)
        .slice(0, limit)
        .map(([key]) => key);
      for (const key of expiredKeys) rateLimits.delete(key);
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
    if (statement.includes('INSERT INTO memories')) {
      const [id, ownerId, category, content, canonicalHash, metadataJson, pinned, createdAt] = bound;
      const duplicateId = memories.some((item) => item.id === id);
      const duplicateHash = memories.some((item) => item.owner_id === ownerId && item.canonical_hash === canonicalHash && !item.deleted_at);
      if (duplicateId || duplicateHash) throw new Error('UNIQUE constraint failed: memories');
      memoryRowid += 1;
      memories.push({
        id,
        owner_id: ownerId,
        category,
        content,
        canonical_hash: canonicalHash,
        metadata_json: metadataJson,
        pinned: Number(pinned) === 1 ? 1 : 0,
        created_at: createdAt,
        updated_at: sqliteNow(),
        deleted_at: null,
        rowid: memoryRowid
      });
      return runResult(1, memoryRowid);
    }
    if (statement.includes('UPDATE memories')) {
      const [category, content, canonicalHash, metadataJson, pinned, id, ownerId] = bound;
      const row = memories.find((item) => item.id === id && item.owner_id === ownerId);
      if (!row) return runResult(0);
      const hashOwner = memories.find((item) => item.owner_id === ownerId && item.canonical_hash === canonicalHash && item.id !== id && !item.deleted_at);
      if (hashOwner) throw new Error('UNIQUE constraint failed: memories.canonical_hash');
      row.category = category;
      row.content = content;
      row.canonical_hash = canonicalHash;
      row.metadata_json = metadataJson;
      row.pinned = Number(pinned) === 1 ? 1 : 0;
      row.updated_at = sqliteNow();
      row.deleted_at = null;
      return runResult(1, row.rowid);
    }
    if (statement.includes('DELETE FROM memories') && statement.includes('WHERE id = ?')) {
      const [id, ownerId] = bound;
      const before = memories.length;
      for (let index = memories.length - 1; index >= 0; index -= 1) {
        const item = memories[index];
        if (item.id === id && item.owner_id === ownerId) memories.splice(index, 1);
      }
      return runResult(before - memories.length);
    }
    if (statement.includes('DELETE FROM memories') && statement.includes('WHERE owner_id = ?') && !statement.includes('WHERE id = ?')) {
      const ownerId = bound[0];
      const before = memories.length;
      for (let index = memories.length - 1; index >= 0; index -= 1) {
        if (memories[index].owner_id === ownerId) memories.splice(index, 1);
      }
      return runResult(before - memories.length);
    }
    return { success: true };
  };

  const db = {
    authAttempts,
    rateLimits,
    auditEvents,
    conversations,
    messages,
    memories,
    get batchCalls() { return batchCalls; },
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
            if (failMemoryWrites && isMemoryStatement(statement)) throw new Error('d1 memories unavailable');
            if (statement.includes('INSERT INTO rate_limits')) {
              const key = bound[0];
              const windowId = currentWindowId();
              const existing = rateLimits.get(key);
              const requestCount = existing && existing.window_id === windowId ? existing.request_count + 1 : 1;
              rateLimits.set(key, {
                window_id: windowId,
                request_count: requestCount,
                updated_at: sqliteNow()
              });
              return { request_count: requestCount };
            }
            if (statement.includes('FROM auth_attempts') && statement.includes('succeeded = 0')) {
              const ipHash = bound[0];
              const cutoff = minutesAgoIso(15);
              const total = authAttempts.filter((row) => row.ip_hash === ipHash && row.succeeded === 0 && row.attempted_at >= cutoff).length;
              return { total };
            }
            if (statement.includes('MIN(attempted_at)')) {
              const [ipHash, cutoff] = bound;
              const oldest = authAttempts
                .filter((row) => row.ip_hash === ipHash && row.succeeded === 1 && row.attempted_at >= cutoff)
                .map((row) => row.attempted_at)
                .sort()[0] || null;
              return { oldest };
            }
            if (statement.includes('FROM auth_attempts') && statement.includes('succeeded = 1')) {
              const ipHash = bound[0];
              const cutoff = minutesAgoIso(statement.includes("-1 day") ? 24 * 60 : 10);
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
            if (statement.includes('COUNT(*) AS total FROM memories')) {
              const ownerId = bound[0];
              return {
                total: memories.filter((item) => item.owner_id === ownerId && !item.deleted_at).length
              };
            }
            if (statement.includes('FROM memories') && statement.includes('canonical_hash')) {
              const [ownerId, hash] = bound;
              const row = memories.find((item) => item.owner_id === ownerId && item.canonical_hash === hash && !item.deleted_at);
              return row ? { ...row } : null;
            }
            if (statement.includes('FROM memories') && statement.includes('WHERE id = ?')) {
              const [id, ownerId] = bound;
              const row = memories.find((item) => item.id === id && item.owner_id === ownerId && !item.deleted_at);
              return row ? { ...row } : null;
            }
            return null;
          });
        },
        all() {
          return enqueue(async () => {
            if (fail) throw new Error('d1 unavailable');
            if (failHistoryWrites && isHistoryStatement(statement)) throw new Error('d1 history unavailable');
            if (failMemoryWrites && isMemoryStatement(statement)) throw new Error('d1 memories unavailable');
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
            if (statement.includes('FROM memories')) {
              const [ownerId, limit] = bound;
              const rows = memories
                .filter((item) => item.owner_id === ownerId && !item.deleted_at)
                .sort((left, right) => Number(right.pinned) - Number(left.pinned) || right.rowid - left.rowid)
                .slice(0, Number(limit) || memories.length)
                .map(({ rowid: _rowid, ...item }) => item);
              return { results: rows };
            }
            return { results: [] };
          });
        },
        run() {
          return enqueue(async () => {
            if (failPrune && statement.includes('DELETE FROM rate_limits')) {
              throw new Error('d1 prune unavailable');
            }
            return executeRun(statement, bound);
          });
        }
      };
      return api;
    },
    batch(statements) {
      batchCalls += 1;
      return (async () => {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        return results;
      })();
    }
  };

  return db;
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

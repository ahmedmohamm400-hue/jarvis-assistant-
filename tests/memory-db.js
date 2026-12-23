function normalise(sql) {
  return String(sql).replace(/\s+/g, " ").trim();
}

export function createMemoryDb({ fail = false, rateCount = 0 } = {}) {
  const conversations = new Map();
  const messages = [];
  let attempts = rateCount;
  let rowid = 0;

  return {
    conversations,
    messages,
    prepare(sql) {
      const statement = normalise(sql);
      return {
        params: [],
        bind(...args) {
          this.params = args;
          return this;
        },
        async first() {
          if (fail) throw new Error("d1 unavailable");
          if (statement.includes("FROM auth_attempts")) return { total: attempts };
          if (statement.includes("FROM conversations")) {
            const [id, ownerId] = this.params;
            const row = conversations.get(id);
            return row && row.owner_id === ownerId ? { id: row.id } : null;
          }
          if (statement.includes("COUNT(*) AS total FROM conversation_messages")) {
            const [conversationId, ownerId] = this.params;
            return {
              total: messages.filter((item) => item.conversation_id === conversationId && item.owner_id === ownerId).length
            };
          }
          return null;
        },
        async all() {
          if (fail) throw new Error("d1 unavailable");
          if (statement.includes("FROM conversation_messages")) {
            const [conversationId, ownerId, limit] = this.params;
            const rows = messages
              .filter((item) => item.conversation_id === conversationId && item.owner_id === ownerId
                && (item.role === "user" || item.role === "assistant"))
              .sort((left, right) => right.rowid - left.rowid)
              .slice(0, Number(limit) || messages.length)
              .map(({ rowid: _rowid, ...item }) => item);
            return { results: rows };
          }
          return { results: [] };
        },
        async run() {
          if (fail) throw new Error("d1 unavailable");
          if (statement.startsWith("DELETE FROM auth_attempts")) return { success: true };
          if (statement.startsWith("INSERT INTO auth_attempts")) {
            attempts += 1;
            return { success: true };
          }
          if (statement.includes("INSERT OR IGNORE INTO conversations")) {
            const [id, ownerId, title] = this.params;
            if (!conversations.has(id)) conversations.set(id, { id, owner_id: ownerId, title });
            return { success: true };
          }
          if (statement.includes("INSERT OR IGNORE INTO conversation_messages")) {
            const [id, conversationId, ownerId, clientMessageId, role, content, sourceRefs] = this.params;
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
                created_at: `2026-12-23T00:00:${String(rowid).padStart(2, "0")}.000Z`,
                rowid
              });
            }
            return { success: true };
          }
          if (statement.startsWith("UPDATE conversations SET updated_at")) return { success: true };
          if (statement.startsWith("DELETE FROM conversation_messages WHERE conversation_id = ? AND owner_id = ? AND id NOT IN")) {
            const keep = new Set(
              messages
                .filter((item) => item.conversation_id === this.params[2] && item.owner_id === this.params[3])
                .sort((left, right) => right.rowid - left.rowid)
                .slice(0, Number(this.params[4]) || 0)
                .map((item) => item.id)
            );
            for (let index = messages.length - 1; index >= 0; index -= 1) {
              const item = messages[index];
              if (item.conversation_id === this.params[0] && item.owner_id === this.params[1] && !keep.has(item.id)) {
                messages.splice(index, 1);
              }
            }
            return { success: true };
          }
          if (statement.startsWith("DELETE FROM conversation_messages WHERE conversation_id = ? AND owner_id = ?")) {
            const [conversationId, ownerId] = this.params;
            for (let index = messages.length - 1; index >= 0; index -= 1) {
              const item = messages[index];
              if (item.conversation_id === conversationId && item.owner_id === ownerId) messages.splice(index, 1);
            }
            return { success: true };
          }
          return { success: true };
        }
      };
    }
  };
}

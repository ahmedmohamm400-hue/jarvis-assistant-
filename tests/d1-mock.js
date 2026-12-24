function currentWindowId(date = new Date()) {
  return date.toISOString().slice(0, 16);
}

function minutesAgoIso(minutes) {
  return new Date(Date.now() - minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ');
}

export function createD1Mock({ fail = false } = {}) {
  const rateLimits = new Map();
  const authAttempts = [];
  const auditEvents = [];
  let chain = Promise.resolve();

  const enqueue = (work) => {
    const run = chain.then(work, work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };

  return {
    authAttempts,
    rateLimits,
    auditEvents,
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
            return null;
          });
        },
        run() {
          return enqueue(async () => {
            if (fail) throw new Error('d1 unavailable');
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

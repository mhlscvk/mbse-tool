/**
 * Test helper: an in-memory stand-in for the Prisma models oauth-ops.ts uses
 * (oAuthClient, oAuthAuthRequest, oAuthToken, user). Supports only the query
 * shapes that module issues: equality, null, {gt}, {lt}, {not: null}, `include`
 * of client/user, and `$transaction([...])`. Not used outside tests.
 */
type Row = Record<string, any>;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, cond]) => {
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('gt' in cond) return v instanceof Date && v > cond.gt;
      if ('lt' in cond) return v instanceof Date && v < cond.lt;
      if ('not' in cond) return cond.not === null ? v !== null && v !== undefined : v !== cond.not;
      if ('in' in cond) return cond.in.includes(v);
    }
    return v === cond;
  });
}

function model(defaults: (data: Row) => Row, include: (row: Row, inc: Row | undefined) => Row) {
  const rows: Row[] = [];
  const uniqueKeys = ['id', 'tokenHash', 'codeHash'];
  const find = (where: Row) => rows.find(r => matches(r, where));
  return {
    rows,
    async create({ data }: { data: Row }) {
      const row = { ...defaults(data), ...data };
      for (const k of uniqueKeys) {
        if (row[k] != null && rows.some(r => r[k] === row[k])) throw Object.assign(new Error(`Unique ${k}`), { code: 'P2002' });
      }
      rows.push(row);
      return { ...row };
    },
    async findUnique({ where, include: inc }: { where: Row; include?: Row }) {
      const r = find(where);
      return r ? include({ ...r }, inc) : null;
    },
    async findFirst({ where, orderBy, select }: { where: Row; orderBy?: Row; select?: Row }) {
      let list = rows.filter(r => matches(r, where));
      if (orderBy) {
        const [[k, dir]] = Object.entries(orderBy);
        list = [...list].sort((a, b) => (a[k] > b[k] ? 1 : -1) * (dir === 'desc' ? -1 : 1));
      }
      const r = list[0];
      if (!r) return null;
      return select ? Object.fromEntries(Object.keys(select).map(k => [k, r[k]])) : { ...r };
    },
    async findMany({ where, include: inc }: { where?: Row; include?: Row } = {}) {
      return rows.filter(r => matches(r, where)).map(r => include({ ...r }, inc));
    },
    async update({ where, data }: { where: Row; data: Row }) {
      const r = find(where);
      if (!r) throw Object.assign(new Error('Not found'), { code: 'P2025' });
      Object.assign(r, data);
      return { ...r };
    },
    async updateMany({ where, data }: { where: Row; data: Row }) {
      const hit = rows.filter(r => matches(r, where));
      hit.forEach(r => Object.assign(r, data));
      return { count: hit.length };
    },
    async deleteMany({ where }: { where: Row }) {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1);
      return { count: before - rows.length };
    },
  };
}

export function createFakePrisma() {
  const users = new Map<string, Row>();
  const db: Row = {};
  db.oAuthClient = model(
    d => ({ createdAt: new Date(), lastUsedAt: null, clientName: null, kind: 'mcp', secretHash: null }),
    r => r,
  );
  db.oAuthAuthRequest = model(
    () => ({ state: null, userId: null, codeHash: null, codeExpiresAt: null, usedAt: null, createdAt: new Date() }),
    (r, inc) => (inc?.client ? { ...r, client: db.oAuthClient.rows.find((c: Row) => c.id === r.clientId) } : r),
  );
  let seq = 0;
  db.oAuthToken = model(
    () => ({ id: `tok${++seq}`, usedAt: null, revokedAt: null, lastUsedAt: null, createdAt: new Date(Date.now() + seq) }),
    (r, inc) => ({
      ...r,
      ...(inc?.user ? { user: users.get(r.userId) } : {}),
      ...(inc?.client ? { client: db.oAuthClient.rows.find((c: Row) => c.id === r.clientId) } : {}),
    }),
  );
  db.$transaction = async (ops: Promise<unknown>[]) => Promise.all(ops);
  db.addUser = (id: string, role = 'EDITOR', email = `${id}@example.com`, name = `User ${id}`) =>
    users.set(id, { id, role, email, name });
  db.reset = () => {
    users.clear();
    for (const m of ['oAuthClient', 'oAuthAuthRequest', 'oAuthToken']) db[m].rows.length = 0;
  };
  return db;
}

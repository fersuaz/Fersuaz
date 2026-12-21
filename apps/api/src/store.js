import { randomUUID } from 'node:crypto';

/**
 * Contrato de almacenamiento. Dos implementaciones:
 *  - MemoryStore: SOLO para pruebas y desarrollo local. Se borra al reiniciar.
 *  - PostgresStore: producción (DigitalOcean Managed PostgreSQL), requiere DATABASE_URL.
 */
export class MemoryStore {
  constructor() { this.users = new Map(); this.audit = []; }

  async findUserByEmail(email) {
    // Sin importar mayúsculas ni espacios guardados de más; si hay dos, primero la activa.
    const k = String(email ?? '').trim().toLowerCase();
    const xs = [...this.users.values()].filter((u) => u.email && u.email.trim().toLowerCase() === k);
    return xs.find((u) => u.status === 'activo') ?? xs[0] ?? null;
  }
  async findUserByUsername(username) {
    const k = String(username ?? '').toLowerCase();
    for (const u of this.users.values()) if (u.username && u.username.toLowerCase() === k) return u;
    return null;
  }
  async findUserById(id) { return this.users.get(id) ?? null; }
  async createUser(user) {
    const row = { id: randomUUID(), createdAt: new Date().toISOString(), ...user };
    this.users.set(row.id, row);
    return row;
  }
  async updateUser(id, patch) {
    const cur = this.users.get(id);
    // Si el correo cambia, hay que verificarlo de nuevo.
    const cambia = patch.email != null && String(patch.email).trim().toLowerCase() !== String(cur?.email ?? '').trim().toLowerCase();
    const row = { ...cur, ...(cambia && !('correoVerificadoEn' in patch) ? { correoVerificadoEn: null } : {}), ...patch, updatedAt: new Date().toISOString() };
    this.users.set(id, row);
    return row;
  }
  async listUsersByStatus(status) {
    return [...this.users.values()].filter((u) => u.status === status);
  }
  async listUsers() { return [...this.users.values()]; }
  async addAudit(entry) { this.audit.push({ at: new Date().toISOString(), ...entry }); }
  /** Auditoría de quien hizo algo (más reciente primero). */
  async listAudit({ actorId = null, actions = null, entityId = null, limit = 300 } = {}) {
    return this.audit.filter((a) => (!actorId || a.actorId === actorId) && (!actions || actions.includes(a.action)) && (!entityId || String(a.entityId) === String(entityId))).slice(-limit).reverse()
      .map((a) => ({ at: a.at, actorId: a.actorId ?? null, action: a.action, entity: a.entity, entityId: a.entityId ?? null, before: a.before ?? null, after: a.after ?? null }));
  }
}

export class PostgresStore {
  constructor(pool) { this.pool = pool; }

  static async connect(url) {
    const { default: pg } = await import('pg');
    // DigitalOcean firma con su propia CA: se pasa en DATABASE_CA (App Platform la expone como ${db.CA_CERT}).
    const ssl = /sslmode=disable/.test(url) ? false
      : process.env.DATABASE_CA ? { ca: process.env.DATABASE_CA, rejectUnauthorized: true } : { rejectUnauthorized: true };
    const pool = new pg.Pool({ connectionString: url.replace(/[?&]sslmode=[^&]*/, ''), ssl });
    return new PostgresStore(pool);
  }

  #map(r) {
    return r && {
      id: r.id, fullName: r.full_name, email: r.email, phone: r.phone, role: r.role,
      position: r.position, pharmacy: r.pharmacy_text, province: r.province_text, farmaciaId: r.farmacia_id ?? null, username: r.username ?? null, debeCambiarClave: r.debe_cambiar_clave === true, sexo: r.sexo ?? null, correoVerificadoEn: r.correo_verificado_en ? new Date(r.correo_verificado_en).toISOString() : null, dosFactores: r.dos_factores === true, fechaNacimiento: r.fecha_nacimiento ?? null, passwordHash: r.password_hash, status: r.status,
      approvedBy: r.approved_by, createdAt: r.created_at,
    };
  }
  async findUserByEmail(email) {
    // Sin importar mayúsculas ni espacios guardados de más; si hay dos, primero la activa.
    const { rows } = await this.pool.query("SELECT * FROM users WHERE lower(btrim(email)) = lower(btrim($1)) ORDER BY (status = 'activo') DESC, created_at LIMIT 1", [String(email ?? '')]);
    return this.#map(rows[0]);
  }
  async findUserByUsername(username) {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE lower(username) = lower($1)', [String(username ?? '')]);
    return this.#map(rows[0]);
  }
  async findUserById(id) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
    const { rows } = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
    return this.#map(rows[0]);
  }
  async createUser(u) {
    const { rows } = await this.pool.query(
      `INSERT INTO users (full_name, email, phone, role, position, pharmacy_text, province_text, password_hash, status, farmacia_id, username, debe_cambiar_clave, sexo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [u.fullName, u.email ?? null, u.phone ?? null, u.role, u.position ?? null, u.pharmacy ?? null, u.province ?? null, u.passwordHash, u.status, u.farmaciaId ?? null, u.username ?? null, u.debeCambiarClave === true, u.sexo ?? null],
    );
    return this.#map(rows[0]);
  }
  async updateUser(id, patch) {
    const { rows } = await this.pool.query(
      `UPDATE users SET status = COALESCE($2, status), approved_by = COALESCE($3, approved_by),
       email = COALESCE($4, email), password_hash = COALESCE($5, password_hash), position = COALESCE($6, position),
       farmacia_id = CASE WHEN $7::boolean THEN $8::uuid ELSE farmacia_id END,
       debe_cambiar_clave = COALESCE($9, debe_cambiar_clave), phone = COALESCE($10, phone), full_name = COALESCE($11, full_name), username = COALESCE($12, username),
       sexo = COALESCE($13, sexo), dos_factores = COALESCE($18::boolean, dos_factores),
       fecha_nacimiento = CASE WHEN $16::boolean THEN NULLIF($17::text, '') ELSE fecha_nacimiento END,
       correo_verificado_en = CASE WHEN $14::boolean THEN $15::timestamptz
         WHEN $4::text IS NOT NULL AND lower(btrim($4::text)) <> lower(btrim(coalesce(email, ''))) THEN NULL ELSE correo_verificado_en END,
       updated_at = now() WHERE id = $1 RETURNING *`,
      [id, patch.status ?? null, patch.approvedBy ?? null, patch.email ?? null, patch.passwordHash ?? null, patch.position ?? null, 'farmaciaId' in patch, patch.farmaciaId ?? null, patch.debeCambiarClave ?? null, patch.phone ?? null, patch.fullName ?? null, patch.username ?? null, patch.sexo ?? null, 'correoVerificadoEn' in patch, patch.correoVerificadoEn ?? null, 'fechaNacimiento' in patch, patch.fechaNacimiento ?? null, typeof patch.dosFactores === 'boolean' ? patch.dosFactores : null],
    );
    return this.#map(rows[0]);
  }
  async listUsersByStatus(status) {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE status = $1 ORDER BY created_at', [status]);
    return rows.map((r) => this.#map(r));
  }
  #usuarios = null;
  /** Todos los usuarios, con la misma memoria por huella que los catálogos (correcta con varios servidores). */
  async listUsers() {
    const { rows: [h] } = await this.pool.query('SELECT count(*)::int AS n, max(created_at) AS c, max(updated_at) AS u FROM users');
    const huella = `${h.n}|${h.c?.toISOString?.() ?? ''}|${h.u?.toISOString?.() ?? ''}`;
    if (this.#usuarios?.huella === huella) return structuredClone(this.#usuarios.filas);
    const { rows } = await this.pool.query('SELECT * FROM users ORDER BY full_name');
    const filas = rows.map((r) => this.#map(r));
    this.#usuarios = { huella, filas };
    return structuredClone(filas);
  }
  async listAudit({ actorId = null, actions = null, entityId = null, limit = 300 } = {}) {
    const w = []; const v = [];
    if (actorId) { v.push(actorId); w.push(`actor_id = $${v.length}`); }
    if (entityId) { v.push(String(entityId)); w.push(`entity_id = $${v.length}`); }
    if (actions?.length) { v.push(actions); w.push(`action = ANY($${v.length})`); }
    v.push(Math.min(Number(limit) || 300, 1000));
    const { rows } = await this.pool.query(`SELECT * FROM audit_logs ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT $${v.length}`, v);
    return rows.map((r) => ({ at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at, actorId: r.actor_id, action: r.action, entity: r.entity, entityId: r.entity_id, before: r.before_value, after: r.after_value }));
  }
  async addAudit(e) {
    await this.pool.query(
      'INSERT INTO audit_logs (actor_id, action, entity, entity_id, before_value, after_value) VALUES ($1,$2,$3,$4,$5,$6)',
      [e.actorId ?? null, e.action, e.entity, String(e.entityId ?? e.entity), e.before == null ? null : JSON.stringify(e.before), e.after == null ? null : JSON.stringify(e.after)],
    );
  }
}

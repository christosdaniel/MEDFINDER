// Audit log data access.
export function createAuditRepo(db) {
  return {
    insert: (e) => db.run('INSERT INTO audit_log (admin_id, actor_type, actor_id, action, target, details, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      e.actorType === 'admin' ? e.actorId ?? null : null, e.actorType ?? null, e.actorId ?? null, e.action, e.target ?? null,
      e.details ? JSON.stringify(e.details) : null, e.ip ?? null),

    async list({ actorType, action, from, to, limit = 200 }) {
      const where = []; const params = [];
      if (actorType) { where.push('l.actor_type = ?'); params.push(actorType); }
      if (action) { where.push('l.action = ?'); params.push(action); }
      if (from) { where.push('l.created_at >= ?::date'); params.push(from); }
      if (to) { where.push(`l.created_at < ?::date + interval '1 day'`); params.push(to); }
      const rows = await db.all(`SELECT l.id, l.actor_type, l.actor_id, l.action, l.target, l.details, l.ip, l.created_at,
          CASE l.actor_type WHEN 'admin' THEN a.name WHEN 'pharmacy' THEN ph.name WHEN 'patient' THEN pt.first_name || ' ' || pt.last_name END AS actor_name
        FROM audit_log l
        LEFT JOIN admins a ON l.actor_type = 'admin' AND a.id = l.actor_id
        LEFT JOIN pharmacies ph ON l.actor_type = 'pharmacy' AND ph.id = l.actor_id
        LEFT JOIN patients pt ON l.actor_type = 'patient' AND pt.id = l.actor_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY l.id DESC LIMIT ?`, ...params, Math.min(Math.max(Number(limit) || 200, 1), 500));
      return rows.map((r) => ({ id: r.id, actorType: r.actor_type, actorId: r.actor_id, actorName: r.actor_name ?? null, action: r.action,
        target: r.target, details: r.details ? JSON.parse(r.details) : null, ip: r.ip, createdAt: r.created_at }));
    },
  };
}

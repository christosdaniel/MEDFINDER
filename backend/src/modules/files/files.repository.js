// Private file rows (always encrypted).
export function createFilesRepo(db) {
  return {
    insert: (f) => db.run(`INSERT INTO private_files (id, kind, owner_type, owner_id, mime, size, key_id, iv, auth_tag, ciphertext) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      f.id, f.kind, f.ownerType, f.ownerId, f.mime, f.size, f.keyId, f.iv, f.tag, f.data),
    get: (id) => db.get('SELECT * FROM private_files WHERE id = ? AND deleted_at IS NULL', id),
    // Removing a file wipes its encrypted bytes too, not only a flag.
    remove: (id) => db.run(`UPDATE private_files SET deleted_at = now(), ciphertext = '\\x'::bytea WHERE id = ?`, id),
    removeAllFor: (ownerType, ownerId) => db.run(`UPDATE private_files SET deleted_at = now(), ciphertext = '\\x'::bytea WHERE owner_type = ? AND owner_id = ? AND deleted_at IS NULL`, ownerType, ownerId),
  };
}

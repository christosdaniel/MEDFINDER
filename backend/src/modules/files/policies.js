// Who may open a private file (Strategy per kind). Unknown kinds or errors → deny.
// Phases 2–3 register `prescription` and `insurance_card` rules that also let the
// pharmacy handling an order see the prescription attached to it.
export function createPolicies() {
  const rules = new Map();
  const ownerOrAdmin = async (user, f) => user.role === 'admin' || (user.role === f.owner_type && user.id === f.owner_id);
  return {
    register(kind, rule) { rules.set(kind, rule); },
    async allows(user, file) {
      try {
        if (await ownerOrAdmin(user, file)) return true;
        const rule = rules.get(file.kind);
        return rule ? (await rule(user, file)) === true : false;
      } catch (e) {
        console.error('File policy failed:', e.message);
        return false; // fail closed
      }
    },
  };
}

// In-process event bus (Observer pattern). Services announce what happened
// ("auth.login_failed", "file.viewed", ...); audit logging and notifications
// subscribe, so modules never call each other for side effects.
export function createEventBus() {
  const handlers = new Map();
  return {
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(handler);
    },
    /** Runs every handler; a failing handler is logged and never breaks the emitter. */
    async emit(event, payload = {}) {
      for (const h of [...(handlers.get(event) || []), ...(handlers.get('*') || [])]) {
        try { await h(payload, event); } catch (e) { console.error(`[events] ${event} handler failed:`, e.message); }
      }
    },
  };
}

export const bus = createEventBus();

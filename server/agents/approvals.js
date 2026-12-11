import crypto from 'node:crypto';

const pending = new Map();

/**
 * Demande une confirmation utilisateur via WebSocket et attend la reponse.
 * Retourne true si approuve, false sinon (timeout inclus).
 */
export function requestApproval({ tool, args, agent, emit, timeoutMs = 180000 }) {
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      emit?.({ type: 'approval_timeout', id });
      resolve(false);
    }, timeoutMs);

    pending.set(id, { resolve, timer });
    emit?.({
      type: 'approval_request',
      id,
      agent,
      tool: tool.name,
      sensitive: !!tool.sensitive,
      description: tool.description,
      args,
    });
  });
}

export function resolveApproval(id, approved) {
  const entry = pending.get(id);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pending.delete(id);
  entry.resolve(!!approved);
  return true;
}

export function pendingApprovals() {
  return [...pending.keys()];
}

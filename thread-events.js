// Shared sidebar metadata is global. Conversation output belongs to its thread.
export function eventThread(method, params = {}) {
  if (['thread/started', 'thread/status/changed', 'thread/name/updated'].includes(method)) return null;
  if (typeof params.threadId === 'string' && params.threadId) return params.threadId;
  if (/^(item|turn|thread)\//.test(method) || method.startsWith('codex/event/')) return '';
  return null;
}

export class ThreadEvents {
  subscriptions = new WeakMap();
  pending = new Map();

  approvals(threadId) {
    return {
      type: 'thread/approvals', threadId,
      requests: [...this.pending.values()].filter(req => req.params.threadId === threadId),
    };
  }

  accepts(client, threadId) {
    return threadId === null || Boolean(threadId && this.subscriptions.get(client) === threadId);
  }

  answer(id, threadId, payload, send) {
    const request = this.pending.get(id);
    if (!request || request.params.threadId !== threadId) throw new Error('Approval is no longer pending in this chat');
    send({id, ...payload});
    this.pending.delete(id);
  }
}

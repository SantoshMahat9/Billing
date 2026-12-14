import type { Request } from 'express';
import { AuditLog } from '../models/AuditLog.js';

interface AuditEntry {
  action: string;
  actor?: { id: string; username: string };
  entityType?: string;
  entityId?: string;
  details?: Record<string, unknown>;
}

// Never pass passwords or tokens in `details`.
export async function recordAudit(req: Request, entry: AuditEntry): Promise<void> {
  const actor = entry.actor ?? req.auth;
  await AuditLog.create({
    actorId: actor?.id,
    actorName: actor?.username,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    details: entry.details,
    ip: req.ip,
  });
}

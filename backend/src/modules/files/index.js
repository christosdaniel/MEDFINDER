// Wires the private-file service with its real dependencies.
import { db } from '../../db.js';
import { bus } from '../../core/events.js';
import { hasDataKey } from '../../core/crypto.js';
import { createFilesRepo } from './files.repository.js';
import { createPolicies } from './policies.js';
import { createFileService } from './files.service.js';

export const filePolicies = createPolicies();
export const files = createFileService({ repo: createFilesRepo(db), bus, policies: filePolicies, hasKey: hasDataKey });

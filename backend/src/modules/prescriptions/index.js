// Wires the prescriptions module and registers who may open a prescription file:
// besides the owner and admins (built in), a pharmacy that has an order with it attached.
import { db } from '../../db.js';
import { bus } from '../../core/events.js';
import { files, filePolicies } from '../files/index.js';
import { createPrescriptionsRepo } from './prescriptions.repository.js';
import { createPrescriptionService } from './prescriptions.service.js';
import { createMatcher } from './match.js';
import { createReader } from './reader.js';
import { config } from '../../config.js';
import { getGemini } from '../../lib/assistant.js';

export const prescriptionsRepo = createPrescriptionsRepo(db);
export const prescriptions = createPrescriptionService({ repo: prescriptionsRepo, files, bus });
export const matchPharmacies = createMatcher({ db });
export const reader = createReader({ config, getAi: getGemini, db });
filePolicies.register('prescription', (user, file) => user.role === 'pharmacy' && prescriptionsRepo.pharmacyCanSee(file.id, user.id));

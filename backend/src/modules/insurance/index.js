// Wires the insurance module. No file policy is registered for `insurance_card`, so only
// the patient who owns a card photo and admins can open it (built into the file store).
import { db } from '../../db.js';
import { bus } from '../../core/events.js';
import { files } from '../files/index.js';
import { notify } from '../../lib/notify.js';
import { encryptText, decryptText } from '../../core/crypto.js';
import { createInsuranceRepo } from './insurance.repository.js';
import { createInsuranceService } from './insurance.service.js';

export const insurance = createInsuranceService({ repo: createInsuranceRepo(db), files, bus, notify, encryptText, decryptText });

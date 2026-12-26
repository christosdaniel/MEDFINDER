import { db } from '../../db.js';
import { pushRepo } from '../push/index.js';
import { bus } from '../../core/events.js';
import { identity } from '../identity/index.js';
import { files } from '../files/index.js';
import { loadOrders, serializeOrder } from '../../routes/orders-common.js';
import { deleteImage } from '../../lib/images.js';
import { prescriptions } from '../prescriptions/index.js';
import { createPrivacyService } from './privacy.service.js';
import { insurance } from '../insurance/index.js';

export const privacy = createPrivacyService({ db, sessions: identity.sessions, files, bus, loadOrders, serializeOrder, deleteImage, prescriptions, insurance, pushDevices: pushRepo });

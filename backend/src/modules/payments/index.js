// Wires the payments module: gateway (Strategy), repository, payout accounts.
import { db, getSetting } from '../../db.js';
import { bus } from '../../core/events.js';
import { config } from '../../config.js';
import { identity } from '../identity/index.js';
import { createGateway } from './gateway.js';
import { createPaymentsRepo } from './payments.repository.js';
import { createPayoutService } from './payouts.service.js';

let gateway = createGateway(config);
export const getGateway = () => gateway;
/** Replace the gateway (tests). */
export function setGateway(g) { gateway = g; }

export const paymentsRepo = createPaymentsRepo(db);
export const payouts = createPayoutService({ repo: paymentsRepo, db, getGateway, identity, bus, getSetting });

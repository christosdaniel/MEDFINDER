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

import { tx } from '../../db.js';
import { announceOrder } from '../../routes/orders-common.js';
import { createPaymentService } from './payments.service.js';
import { notify } from '../../lib/notify.js';
import { createRefunds } from './refunds.js';
export const refunds = createRefunds({ repo: paymentsRepo, db, getGateway, bus, notify });
bus.on('order.cancelled', ({ orderId }) => refunds.onOrderClosed(orderId));
export const payments = createPaymentService({ repo: paymentsRepo, db, tx, getGateway, bus, identity, getSetting, config, payouts, announceOrder });

// Which screen a tapped notification opens. Run: node --experimental-strip-types --test mobile/lib/push-routes.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeForNotification } from './push-routes.ts';

test('order and refund notifications open the order', () => {
  assert.equal(routeForNotification({ type: 'order', orderId: '7' }), '/order/7');
  assert.equal(routeForNotification({ type: 'refund', orderId: 12 }), '/order/12');
  assert.equal(routeForNotification({ type: 'prescription_rejected', orderId: '3' }), '/order/3');
});
test('insurance opens the card, restock opens the medicine', () => {
  assert.equal(routeForNotification({ type: 'insurance' }), '/insurance');
  assert.equal(routeForNotification({ type: 'restock', medicineId: '3' }), '/medicine/3');
});
test('anything else, or missing ids, opens Notifications', () => {
  assert.equal(routeForNotification({ type: 'welcome' }), '/notifications');
  assert.equal(routeForNotification({ type: 'order' }), '/notifications');
  assert.equal(routeForNotification({ type: 'order', orderId: '../x' }), '/notifications');
  assert.equal(routeForNotification(undefined), '/notifications');
});

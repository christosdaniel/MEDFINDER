// Which screen a tapped notification opens (patient app). No imports, so it can be tested with plain node.
type Data = Record<string, unknown> | undefined | null;

const ORDER_TYPES = new Set(['order', 'refund', 'prescription_checked', 'prescription_rejected']);
const id = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)) ? String(v) : null);

export function routeForNotification(data: Data): string {
  const type = data?.type;
  if (typeof type === 'string' && ORDER_TYPES.has(type) && id(data?.orderId)) return `/order/${id(data?.orderId)}`;
  if (type === 'insurance') return '/insurance';
  if (type === 'restock' && id(data?.medicineId)) return `/medicine/${id(data?.medicineId)}`;
  return '/notifications';
}

import { createApi } from '@medfinder/web-shared';

export const api = createApi('mf_pharmacy_token');

export type Pharmacy = {
  id: number; name: string; ownerName: string; email: string; phone: string; whatsapp: string | null;
  licenseNumber: string; address: string; area: string | null; city: string; region: string;
  lat: number | null; lng: number | null; bio: string | null; openingHours: string | null;
  offersDelivery: boolean; deliveryFee: number; deliveryRadiusKm: number;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'suspended'; rejectionReason: string | null;
  subscriptionStatus: 'trial' | 'active' | 'expired'; subscriptionExpiresAt: string | null;
  lastSyncAt: string | null; createdAt: string; approvedAt: string | null; logoImageId: number | null;
  coverImageId: number | null; brandColor: string | null;
  preferences: Partial<import('./appearance').Appearance>;
  riderCollectsCash?: boolean;
  emailVerified?: boolean; twoFactor?: boolean; passwordWeak?: boolean; consentNeeded?: boolean;
};

/** A discount on a stock item. `active` is false once it has ended or a new price is no longer below the normal price. */
export type Discount = { kind: 'percent' | 'price'; value: number; for: 'everyone' | 'insured'; endsOn: string | null; active: boolean };
export type InventoryItem = {
  discount?: Discount | null; discountedPrice?: number | null;
  id: number; medicineId: number; name: string; strength: string; form: string | null; category: string | null;
  requiresPrescription: boolean; price: number; quantity: number; lowStockThreshold: number; sku: string | null;
  stock: string; updatedAt: string; imageId: number | null; catalogueImageId: number | null; catalogueImageCredit: string | null;
};

export type OrderRx = { status: 'none' | 'pending' | 'checked' | 'approved_without' | 'rejected'; reason: string | null; reasonText: string | null; checkedAt: string | null; fileId: string | null; mime: string | null; deleted: boolean };

export type Order = {
  id: number; code: string; status: string; statusText: string; method: 'pickup' | 'delivery';
  deliveryAddress: string | null; deliveryLat: number | null; deliveryLng: number | null;
  paymentMethod: string; paymentStatus: string; paidAt?: string | null; refundStatus?: 'pending' | 'refunded' | 'failed' | null; subtotal: number; deliveryFee: number; total: number;
  note: string | null; pharmacyNote: string | null; createdAt: string; updatedAt: string;
  items: { medicineId: number; name: string; strength: string; unitPrice: number; listPrice?: number | null; priceTag?: 'sale' | 'insured' | null; quantity: number; imageId: number | null; requiresPrescription?: boolean }[];
  rx: OrderRx;
  timeline: { status: string; statusText: string; note: string | null; at: string }[];
  patient: { id: number; name: string; phone: string; email: string | null; address: string | null; avatarImageId: number | null };
  /** Set when the patient ordered for someone else: call this person. */
  recipient?: { name: string; phone: string } | null;
  nextStatuses: string[];
  patientCompletedOrders?: number;
};

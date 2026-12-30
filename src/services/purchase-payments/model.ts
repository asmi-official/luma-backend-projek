import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

export type PurchasePaymentKind = 'full' | 'deposit' | 'final';
/** waiting = supplier belum menjawab, denied = supplier bilang uangnya belum masuk */
export type PurchasePaymentState = 'waiting' | 'received' | 'denied' | 'cancelled';

/** Satu pembayaran PO beserta jawaban supplier. Uangnya sendiri tercatat di Pengeluaran (purchase_id) */
export interface PurchasePaymentAttributes {
  id: string;
  purchase_order_id: string;
  purchase_id: string;
  kind: PurchasePaymentKind;
  amount: number;
  /** Tagihan PO dan jumlah yang sudah dibayar, termasuk yang ini, pada saat itu */
  bill_total: number;
  paid_total: number;
  /** 'YYYY-MM-DD', tanggal transfernya */
  paid_date: string;
  proof_url: string;
  recorded_by: string;
  /** Kode di QR. Berbeda dari id, yang membuka halaman cek supplier */
  check_code: string;
  /** Terakhir terkirim ke WhatsApp supplier; null = belum pernah berhasil */
  sent_at: Date | null;
  /**
   * Batas supplier menjawab, dihitung dari pengiriman pertama. Sesudahnya dianggap diterima. Kosong lagi begitu supplier bilang
   * belum, jadi yang pernah dibantah selalu menunggu jawabannya
   */
  auto_confirm_at: Date | null;
  reminded_at: Date | null;
  received_at: Date | null;
  /** null saat received_at terisi = dikonfirmasi otomatis, bukan oleh supplier */
  received_by: string | null;
  /** Dikosongkan saat buktinya dikirim lagi, karena supplier diminta mengecek ulang */
  denied_at: Date | null;
  denied_by: string | null;
  denied_note: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  owner_id: string;
}

export type PurchasePaymentCreationAttributes = Optional<
  PurchasePaymentAttributes,
  | 'id'
  | 'check_code'
  | 'sent_at'
  | 'auto_confirm_at'
  | 'reminded_at'
  | 'received_at'
  | 'received_by'
  | 'denied_at'
  | 'denied_by'
  | 'denied_note'
  | 'cancelled_at'
  | 'cancelled_by'
  | 'cancel_reason'
>;

class PurchasePayment extends Model<PurchasePaymentAttributes, PurchasePaymentCreationAttributes> implements PurchasePaymentAttributes {
  declare id: string;
  declare purchase_order_id: string;
  declare purchase_id: string;
  declare kind: PurchasePaymentKind;
  declare amount: number;
  declare bill_total: number;
  declare paid_total: number;
  declare paid_date: string;
  declare proof_url: string;
  declare recorded_by: string;
  declare check_code: string;
  declare sent_at: Date | null;
  declare auto_confirm_at: Date | null;
  declare reminded_at: Date | null;
  declare received_at: Date | null;
  declare received_by: string | null;
  declare denied_at: Date | null;
  declare denied_by: string | null;
  declare denied_note: string | null;
  declare cancelled_at: Date | null;
  declare cancelled_by: string | null;
  declare cancel_reason: string | null;
  declare owner_id: string;
  declare created_at: Date;

  get is_auto_confirmed(): boolean {
    return !!this.received_at && !this.received_by;
  }

  get state(): PurchasePaymentState {
    if (this.cancelled_at) return 'cancelled';
    if (this.received_at) return 'received';
    return this.denied_at ? 'denied' : 'waiting';
  }
}

const money = (name: 'amount' | 'bill_total' | 'paid_total') => ({
  type: DataTypes.DECIMAL(14, 2),
  allowNull: false,
  get(this: PurchasePayment) {
    return Number(this.getDataValue(name));
  },
});

PurchasePayment.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    purchase_order_id: { type: DataTypes.UUID, allowNull: false },
    purchase_id: { type: DataTypes.UUID, allowNull: false },
    kind: { type: DataTypes.STRING(20), allowNull: false },
    amount: money('amount'),
    bill_total: money('bill_total'),
    paid_total: money('paid_total'),
    paid_date: { type: DataTypes.DATEONLY, allowNull: false },
    proof_url: { type: DataTypes.TEXT, allowNull: false },
    recorded_by: { type: DataTypes.STRING, allowNull: false },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    sent_at: { type: DataTypes.DATE, allowNull: true },
    auto_confirm_at: { type: DataTypes.DATE, allowNull: true },
    reminded_at: { type: DataTypes.DATE, allowNull: true },
    received_at: { type: DataTypes.DATE, allowNull: true },
    received_by: { type: DataTypes.STRING(100), allowNull: true },
    denied_at: { type: DataTypes.DATE, allowNull: true },
    denied_by: { type: DataTypes.STRING(100), allowNull: true },
    denied_note: { type: DataTypes.STRING(500), allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING, allowNull: true },
    cancel_reason: { type: DataTypes.STRING(200), allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'purchase_payments', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default PurchasePayment;

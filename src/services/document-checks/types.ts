import type { Pack } from '../../utils/pack';

/** Huruf pertama nomor dokumennya (bb = bukti bayar PO, yang memakai nomor PO-nya; ks = kesepakatan harga atau biaya), dipakai di alamat QR: /cek/<jenis>/<check_code> */
export type DocumentKind = 'so' | 'do' | 'po' | 'rt' | 'bb' | 'pr' | 'ks' | 'dn' | 'cn';

/**
 * Isi dokumen yang tersimpan, untuk dicocokkan dengan PDF. Siapa pun yang memegang PDF-nya bisa membukanya, jadi tanpa id,
 * nomor WhatsApp, dan alamat; nomor rekening disamarkan.
 */
export interface DocumentCheck {
  /** Nama jenisnya di kalimat: "Invoice", "Surat jalan" */
  title: string;
  no: string;
  /** official = berlaku, pending = berlaku tetapi belum selesai, cancelled = tidak dipakai lagi */
  state: 'official' | 'pending' | 'cancelled';
  /** Melanjutkan judulnya: "tercatat lunas" */
  status: string;
  issuer: string;
  facts: { label: string; value: string }[];
  /** quantity dan price per `unit`; dibeli per satuan besar kalau pack_unit terisi */
  items: ({ name: string; quantity: number; unit: string; price?: number } & Pack)[];
  total?: { label: string; amount: number };
  /** Kejadian yang sudah tercatat, berurutan */
  events: { label: string; at: Date }[];
}

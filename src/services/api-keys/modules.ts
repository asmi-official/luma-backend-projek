import { MARKETING_MENUS } from '../access/menus';

export type ApiAccessLevel = 'read' | 'write';

interface ApiModule {
  label: string;
  /** Alamat di bawah /api yang dibuka modul ini */
  paths: string[];
  /** Menu yang setara, supaya aturan menu untuk karyawan ikut berlaku untuk key */
  menus: string[];
  /** false = key hanya bisa membaca, karena mengubahnya menyangkut akun login atau pengaturan pembayaran */
  writable: boolean;
}

/**
 * Semua yang bisa dibuka lewat x-api-key. Route yang tidak ada di sini selalu ditolak, jadi route baru tertutup
 * sampai sengaja didaftarkan. Sengaja tidak dibuka: login dan profil, role, pembuatan key, kunci Midtrans,
 * AI Connect, Chat AI, dokumen lepas, notifikasi, dan laporan bantuan.
 */
export const API_MODULES = {
  products: { label: 'Produk', paths: ['/products', '/copy-jobs'], menus: ['Produk'], writable: true },
  master: { label: 'Kategori & Satuan', paths: ['/flex-params'], menus: ['Kategori'], writable: true },
  promos: { label: 'Promo', paths: ['/promos'], menus: ['Event Promo', 'Event & Promo'], writable: true },
  transactions: { label: 'Transaksi', paths: ['/transactions'], menus: ['Kasir', 'Riwayat Transaksi'], writable: true },
  payment_methods: { label: 'Metode Pembayaran', paths: ['/payment-methods'], menus: ['Metode Pembayaran'], writable: false },
  inventory: { label: 'Inventory', paths: ['/inventories'], menus: ['Inventory'], writable: true },
  purchases: { label: 'Pengeluaran', paths: ['/purchases'], menus: ['Pengeluaran'], writable: true },
  branches: { label: 'Cabang & Dashboard', paths: ['/cabangs', '/dashboard'], menus: ['Cabang'], writable: false },
  employees: { label: 'Karyawan', paths: ['/karyawan'], menus: ['Karyawan'], writable: false },
  marketing: {
    label: 'Pemasaran',
    paths: [
      '/marketing-briefs',
      '/marketing-asset-folders',
      '/marketing-assets',
      '/marketing-content-categories',
      '/marketing-contents',
      '/marketing-schedules',
      '/marketing-publications',
      '/marketing-audience',
      '/marketing-social-accounts',
    ],
    // akun sosial media hanya bisa dilihat: menu yang boleh mengubahnya tidak ikut diberikan
    menus: MARKETING_MENUS.filter((menu) => menu !== 'Akun Sosial Media'),
    writable: true,
  },
} satisfies Record<string, ApiModule>;

export type ApiModuleKey = keyof typeof API_MODULES;

export const API_MODULE_KEYS = Object.keys(API_MODULES) as ApiModuleKey[];

const moduleByPath = new Map<string, ApiModuleKey>(API_MODULE_KEYS.flatMap((key) => API_MODULES[key].paths.map((path) => [`/api${path}`, key] as const)));

/** Modul pemilik sebuah router, mis. "/api/products" */
export const findApiModule = (baseUrl: string): ApiModuleKey | undefined => moduleByPath.get(baseUrl);

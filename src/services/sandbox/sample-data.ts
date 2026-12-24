/** Isi usaha contoh. Semua nama, nomor, dan harga di sini karangan */

export const BRANCHES = [
  { company_name: 'Kopi Contoh', address: 'Jl. Contoh No. 1, Jakarta', phone: '081200000001', open_time: '08:00:00', close_time: '22:00:00' },
  { company_name: 'Kopi Contoh Bandung', address: 'Jl. Contoh No. 2, Bandung', phone: '081200000002', open_time: '09:00:00', close_time: '21:00:00' },
];

export const CATEGORIES = [
  { value_param: 'Kopi', description: 'Minuman berbahan kopi' },
  { value_param: 'Non Kopi', description: 'Minuman tanpa kopi' },
  { value_param: 'Makanan', description: 'Makanan ringan' },
];

export const PRODUCTS = [
  { name: 'Kopi Susu Gula Aren', category: 'Kopi', unit: 'gelas', cost_price: 8000, sell_price: 20000, stock: 100, is_promo: true },
  { name: 'Americano', category: 'Kopi', unit: 'gelas', cost_price: 6000, sell_price: 18000, stock: 80, is_promo: false },
  { name: 'Matcha Latte', category: 'Non Kopi', unit: 'gelas', cost_price: 10000, sell_price: 24000, stock: 60, is_promo: false },
  { name: 'Es Teh Lemon', category: 'Non Kopi', unit: 'gelas', cost_price: 3000, sell_price: 12000, stock: 120, is_promo: false },
  { name: 'Roti Bakar Cokelat', category: 'Makanan', unit: 'porsi', cost_price: 7000, sell_price: 18000, stock: 40, is_promo: false },
  // sengaja menipis, untuk mencoba penolakan stok kurang
  { name: 'Croissant', category: 'Makanan', unit: 'pcs', cost_price: 9000, sell_price: 22000, stock: 2, is_promo: false },
];

export const PROMO = {
  name: 'Promo Contoh',
  description: 'Potongan untuk Kopi Susu Gula Aren',
  discount_type: 'percentage' as const,
  discount_value: '10',
  discount_text: 'Diskon 10%',
};

export const INVENTORIES = [
  { name: 'Biji Kopi', unit: 'kg', stock: 10, remaining_stock: 7.5, used_by: { product: 'Americano', quantity: 18, unit: 'gram' } },
  { name: 'Susu Segar', unit: 'liter', stock: 20, remaining_stock: 12, used_by: { product: 'Kopi Susu Gula Aren', quantity: 150, unit: 'ml' } },
];

export const PURCHASES = [
  {
    supplier_name: 'Pemasok Contoh', note: 'Belanja bahan', days_ago: 6,
    items: [
      { item_name: 'Biji Kopi', quantity: 10, unit: 'kg', unit_price: 120000 },
      { item_name: 'Susu Segar', quantity: 20, unit: 'liter', unit_price: 18000 },
    ],
  },
  { supplier_name: 'Toko Kemasan Contoh', note: null, days_ago: 2, items: [{ item_name: 'Gelas Plastik', quantity: 5, unit: 'pak', unit_price: 35000 }] },
];

export const EMPLOYEES = [
  { name: 'Rina Contoh', email: 'rina@example.com', phone: '081200000011', role: 'Kasir' },
  { name: 'Budi Contoh', email: 'budi@example.com', phone: '081200000012', role: 'Kasir' },
];

export const SALES_PER_BRANCH = 30;

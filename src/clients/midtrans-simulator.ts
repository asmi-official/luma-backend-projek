/**
 * Pengganti Midtrans untuk usaha contoh (sandbox API integrasi): bentuk balasannya sama, tetapi tidak ada yang
 * dikirim ke Midtrans dan tidak ada uang yang berpindah.
 *
 * Pembayaran dianggap lunas begitu statusnya ditanyakan, jadi developer bisa mencoba alur pending sampai lunas
 * tanpa membayar.
 */

/** Tidak bisa dipasang lewat menu: server key dari Owner selalu dites ke Midtrans asli dan yang ini akan ditolak */
export const SIMULATED_SERVER_KEY = 'LUMA-SANDBOX';

type ChargeInput = {
  payment_type: string;
  transaction_details: { order_id: string; gross_amount: number };
  bank_transfer?: { bank: string };
};

const SIMULATED_NUMBER = '8800123456789012';

// ditutup lalu langsung ditanyakan statusnya, jadi cukup diingat sampai pertanyaan itu
const closedOrders = new Set<string>();

const vaNumber = ({ payment_type, bank_transfer }: ChargeInput) => {
  if (payment_type === 'echannel') return { bill_key: SIMULATED_NUMBER, biller_code: '88001' };
  if (payment_type === 'permata') return { permata_va_number: SIMULATED_NUMBER };
  return bank_transfer ? { va_numbers: [{ bank: bank_transfer.bank, va_number: SIMULATED_NUMBER }] } : {};
};

const simulateCharge = (input: ChargeInput) => {
  const url = `${process.env.BASE_URL ?? 'http://localhost:4000'}/assets/sandbox/pembayaran.svg`;
  return {
    code: 201,
    body: {
      payment_type: input.payment_type,
      transaction_status: 'pending',
      transaction_id: `sandbox-${input.transaction_details.order_id}`,
      gross_amount: `${input.transaction_details.gross_amount}.00`,
      ...vaNumber(input),
      // sama seperti Midtrans, OVO tidak punya tautan: tagihannya muncul di aplikasi OVO
      actions: input.payment_type === 'ovo' ? [] : ['generate-qr-code', 'deeplink-redirect'].map((name) => ({ name, url })),
    },
  };
};

export const simulateMidtrans = (path: string, data: unknown) => {
  if (path === 'charge') return simulateCharge(data as ChargeInput);

  const [order_id = '', action] = path.split('/');
  if (action === 'expire') {
    closedOrders.add(order_id);
    return { code: 407, body: { transaction_status: 'expire' } };
  }
  const isClosed = closedOrders.delete(order_id);
  return { code: 200, body: { transaction_status: isClosed ? 'expire' : 'settlement', transaction_id: `sandbox-${order_id}` } };
};

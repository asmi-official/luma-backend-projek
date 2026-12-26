import { wibDate, wibDayStart } from '../../utils/time';

/**
 * Momen yang ramai di Indonesia, supaya ide konten mengikuti waktunya. Tanggal Hijriah dan Imlek dihitung dari kalender
 * bawaan Node, jadi tidak perlu diperbarui tiap tahun; penetapan resminya bisa berbeda satu hari.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const LOOK_AHEAD_DAYS = 14;

// kunci: bulan/tanggal
const FIXED: Record<string, string> = {
  '1/1': 'Tahun Baru',
  '2/14': 'Hari Valentine',
  '4/21': 'Hari Kartini',
  '5/1': 'Hari Buruh',
  '8/17': 'Hari Kemerdekaan Indonesia',
  '10/2': 'Hari Batik Nasional',
  '11/11': 'Belanja 11.11',
  '12/12': 'Harbolnas 12.12',
  '12/22': 'Hari Ibu',
  '12/25': 'Natal',
  '12/31': 'Malam Tahun Baru',
};
const HIJRI: Record<string, string> = {
  '1/1': 'Tahun Baru Islam',
  '3/12': 'Maulid Nabi',
  '10/1': 'Idul Fitri',
  '12/10': 'Idul Adha',
};
const CHINESE: Record<string, string> = { '1/1': 'Tahun Baru Imlek' };
const RAMADAN_MONTH = '9/';

const calendar = (name: string) =>
  new Intl.DateTimeFormat(`en-u-ca-${name}`, { month: 'numeric', day: 'numeric', timeZone: 'Asia/Jakarta' });
const gregorian = calendar('gregory');
const hijri = calendar('islamic-umalqura');
const chinese = calendar('chinese');
// kalender Hijriah menambahkan nama era di belakang tanggalnya
const monthDay = (formatter: Intl.DateTimeFormat, at: Date): string => formatter.format(at).split(' ')[0]!;

/** Momen dari hari tayang sampai dua minggu sesudahnya, urut dari yang terdekat */
export const upcomingMoments = (at: Date): string[] => {
  const start = wibDayStart(wibDate(at)).getTime();
  const moments: string[] = [];
  for (let day = 0; day <= LOOK_AHEAD_DAYS; day += 1) {
    const date = new Date(start + day * DAY_MS);
    const islamic = monthDay(hijri, date);
    const names = [
      FIXED[monthDay(gregorian, date)],
      HIJRI[islamic],
      CHINESE[monthDay(chinese, date)],
      islamic.startsWith(RAMADAN_MONTH) && !moments.some((moment) => moment.startsWith('Ramadhan')) && 'Ramadhan',
    ];
    const when = day === 0 ? 'sedang berlangsung' : `${day} hari lagi`;
    for (const name of names) if (name) moments.push(`${name} (${when})`);
  }
  return moments;
};

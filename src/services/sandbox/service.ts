import { createHash } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { findPusatByOwner } from '../company/repository';
import { purgeUploadsService } from '../documents/service';
import { deleteBusinessData, lockBusiness } from './repository';
import { seedSandbox } from './seed';

/**
 * Usaha contoh untuk key uji coba API integrasi, satu untuk tiap Owner: salinan sebagian usaha aslinya. Datanya ada di
 * tabel yang sama dengan usaha lain dan dipisahkan oleh owner_id, jadi API-nya berperilaku persis seperti yang asli.
 *
 * owner_id-nya dihitung dari Owner aslinya, tanpa baris di users: tidak perlu kolom penghubung, dan tidak ada akun
 * yang bisa dipakai login.
 */
export const sandboxOwnerId = (owner_id: string): string => {
  const hash = createHash('sha256').update(`luma-sandbox:${owner_id}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

const withSandbox = (owner_id: string, run: (sandbox_id: string, t: Transaction) => Promise<void>): Promise<void> =>
  sequelize.transaction(async (t) => {
    const sandbox_id = sandboxOwnerId(owner_id);
    // dua key uji coba yang dibuat bersamaan tidak boleh mengisi data contoh dua kali
    await lockBusiness(sandbox_id, t);
    await run(sandbox_id, t);
  });

export const ensureSandboxService = (owner_id: string): Promise<void> =>
  withSandbox(owner_id, async (sandbox_id, t) => {
    if (!(await findPusatByOwner(sandbox_id, t))) await seedSandbox(sandbox_id, owner_id, t);
  });

/** Menerima Owner aslinya, bukan id usaha contohnya, supaya data usaha sungguhan tidak mungkin ikut terhapus */
export const resetSandboxService = (owner_id: string): Promise<void> =>
  withSandbox(owner_id, async (sandbox_id, t) => {
    await deleteBusinessData(sandbox_id, t);
    await purgeUploadsService(sandbox_id, t);
    await seedSandbox(sandbox_id, owner_id, t);
  });

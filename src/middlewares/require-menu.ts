import type { NextFunction, Request, Response } from 'express';
import { getAllowedMenus } from '../services/access/service';
import { ForbiddenError, handleError } from '../utils/app-error';

export { MARKETING_MENUS } from '../services/access/menus';

type MenuRule = {
  /** Menu yang boleh membaca (GET). 'any' = semua akun usaha ini, untuk data yang dipakai banyak halaman. Bawaan: sama dengan write */
  read?: string[] | 'any';
  /** Menu yang boleh membuat, mengubah, dan menghapus */
  write: string[];
};

/** Dipasang setelah authenticate. Owner selalu lolos; karyawan harus punya salah satu menunya lewat role. */
export const requireMenu =
  ({ write, read = write }: MenuRule) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const needed = req.method === 'GET' ? read : write;
      if (needed !== 'any') {
        const menus = await getAllowedMenus(req.user!);
        if (menus && !needed.some((menu) => menus.includes(menu))) {
          throw new ForbiddenError('Role Anda tidak punya akses ke menu ini');
        }
      }
      next();
    } catch (err) {
      handleError(err, res);
    }
  };

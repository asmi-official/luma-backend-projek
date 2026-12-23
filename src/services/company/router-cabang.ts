import { Router } from 'express';
import {
  createCabang,
  getAllCabangs,
  getCabangById,
  updateCabang,
  deleteCabang,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

// cabang disimpan di tabel companies (company_cabang = true),
// tapi punya route sendiri supaya kontraknya jelas untuk frontend
const router = Router();

router.use(authenticate);

router.post('/', createCabang);
router.get('/', getAllCabangs);
// daftar cabang dipakai form di banyak halaman; detailnya hanya untuk menu Cabang
router.get('/:id', requireMenu({ write: ['Cabang'] }), getCabangById);
router.put('/:id', updateCabang);
router.delete('/:id', deleteCabang);

export default router;

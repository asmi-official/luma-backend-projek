import { Router } from 'express';
import {
  createCabang,
  getAllCabangs,
  getCabangById,
  updateCabang,
  deleteCabang,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';

// cabang disimpan di tabel companies (company_cabang = true),
// tapi punya route sendiri supaya kontraknya jelas untuk frontend
const router = Router();

router.use(authenticate);

router.post('/', createCabang);
router.get('/', getAllCabangs);
router.get('/:id', getCabangById);
router.put('/:id', updateCabang);
router.delete('/:id', deleteCabang);

export default router;

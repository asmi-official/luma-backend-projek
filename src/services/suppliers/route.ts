import { Router } from 'express';
import { createSupplier, deleteSupplier, getSupplierById, getSuppliers, updateSupplier } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
// form Purchase Order dan kesepakatan supplier memilih supplier dari sini
router.use(requireMenu({ read: ['Supplier', 'Purchase Order', 'Debit & Credit Note'], write: ['Supplier'] }));

router.post('/', createSupplier);
router.get('/', getSuppliers);
router.get('/:id', getSupplierById);
router.put('/:id', updateSupplier);
router.delete('/:id', deleteSupplier);

export default router;

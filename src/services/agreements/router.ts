import { Router, type Request, type Response } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { parsePagination, sendPaginated } from '../../utils/api-response';
import { respond } from '../../utils/respond';
import { getAgreementsService } from './list';

const getAgreements = (req: Request, res: Response): Promise<void> => {
  const paging = parsePagination(req.query as Record<string, unknown>);
  return respond(res, () => getAgreementsService(req.user!, req.query, paging.page, paging.limit), ({ rows, count }) => sendPaginated(res, rows, count, paging, 'Berhasil mengambil data kesepakatan'));
};

const router = Router();

router.get('/', authenticate, requireMenu({ write: ['Debit & Credit Note'] }), getAgreements);

export default router;

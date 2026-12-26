import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import { createFeedback, findAllFeedbacks, findFeedbackById, countFeedbackSummary } from './repository';
import { createFeedbackStatusHistory } from '../feedback-status-histories/repository';
import { FEEDBACK_TYPES } from './model';
import { generateSerialNumber } from '../naming-series/service';
import { findUserById } from '../users/repository';
import { uploadDocumentService } from '../documents/service';
import { NotFoundError, BadRequestError } from '../../utils/app-error';
import { CreateFeedbackInput } from './types';
import { resolveCompanyCode, resolveOwnerId } from '../access/service';

const TITLE_MAX_LENGTH = 150;
const MODULE_MAX_LENGTH = 100;
const DETAILS_MAX_LENGTH = 2000;

type Requester = { user_id: string; role: string; email: string };

// semua field dicek sekaligus, supaya form bisa menandai setiap field yang salah dalam satu kali kirim
const validateCreateInput = (input: CreateFeedbackInput, file?: Express.Multer.File) => {
  const errors: { field: string; message: string }[] = [];
  const title = input.title?.trim() ?? '';
  const module = input.module?.trim() ?? '';
  const details = input.details?.trim() ?? '';

  if (!input.type || !FEEDBACK_TYPES.includes(input.type)) {
    errors.push({ field: 'type', message: 'Tipe laporan wajib dipilih' });
  }
  if (!title) errors.push({ field: 'title', message: 'Judul laporan wajib diisi' });
  else if (title.length > TITLE_MAX_LENGTH) {
    errors.push({ field: 'title', message: `Judul laporan maksimal ${TITLE_MAX_LENGTH} karakter` });
  }
  if (!module) errors.push({ field: 'module', message: 'Modul terkait wajib dipilih' });
  else if (module.length > MODULE_MAX_LENGTH) {
    errors.push({ field: 'module', message: `Modul terkait maksimal ${MODULE_MAX_LENGTH} karakter` });
  }
  if (!details) errors.push({ field: 'details', message: 'Detail laporan wajib diisi' });
  else if (details.length > DETAILS_MAX_LENGTH) {
    errors.push({ field: 'details', message: `Detail laporan maksimal ${DETAILS_MAX_LENGTH} karakter` });
  }
  // tipe & ukuran file sudah dijaga feedbackUpload di router; di sini cukup memastikan ada
  if (!file) errors.push({ field: 'attachment', message: 'Lampiran wajib diunggah' });

  if (errors.length > 0) throw new BadRequestError('Validasi gagal', errors);

  return { title, module, details };
};

/** Laporan baru dari pengguna: status awal "submitted", tercatat juga sebagai baris pertama riwayat status */
export const createFeedbackService = async (
  input: CreateFeedbackInput,
  requester: Requester,
  t: Transaction,
  file?: Express.Multer.File
) => {
  const { title, module, details } = validateCreateInput(input, file);
  const owner_id = await resolveOwnerId(requester, t);
  const company_code = await resolveCompanyCode(requester, t);
  const reporter = await findUserById(requester.user_id, t);

  const id = crypto.randomUUID();
  const feedback_number = await generateSerialNumber('FEEDBACK', owner_id, 'FB', new Date().getFullYear(), company_code, t);

  // lampiran disimpan lewat documents service; id & url-nya dari sana, bukan dari body
  const doc = await uploadDocumentService(
    file!,
    {
      user_id: requester.user_id,
      created_by: requester.email,
      updated_by: requester.email,
      ref_id: id,
      ref_type: 'FILE_FEEDBACK',
    },
    t
  );

  await createFeedback(
    {
      id,
      feedback_number,
      type: input.type,
      title,
      module,
      details,
      status: 'submitted',
      attachment_id: doc.id,
      attachment_url: doc.file_url,
      attachment_name: file!.originalname,
      attachment_type: file!.mimetype,
      attachment_size: file!.size,
      reporter_name: reporter?.full_name || requester.email,
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  await createFeedbackStatusHistory(
    {
      feedback_id: id,
      status: 'submitted',
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  // dibaca ulang supaya riwayat status ikut lewat include
  return findFeedbackById(id, t);
};

export const getAllFeedbacksService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string
) => {
  const owner_id = await resolveOwnerId(requester, t);

  // search mencakup nomor laporan, judul, dan modul terkait
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    owner_id,
    ...(keyword && {
      [Op.and]: [
        {
          [Op.or]: [
            { feedback_number: { [Op.iLike]: '%' + keyword + '%' } },
            { title: { [Op.iLike]: '%' + keyword + '%' } },
            { module: { [Op.iLike]: '%' + keyword + '%' } },
          ],
        },
      ],
    }),
  };

  const { rows, count } = await findAllFeedbacks(effectiveWhere, order, page, limit, t);

  // ringkasan dihitung tanpa filter status dari user, supaya angka status lain tidak jadi 0
  const { status: _status, ...whereWithoutStatus } = effectiveWhere as Record<string, unknown>;
  const summary = await countFeedbackSummary(whereWithoutStatus as WhereOptions, t);

  return { rows, count, summary };
};

export const getFeedbackByIdService = async (id: string, requester: { user_id: string; role: string }, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  const feedback = await findFeedbackById(id, t);

  // milik owner lain diperlakukan seperti tidak ada, supaya id orang lain tidak bisa ditebak
  if (!feedback || feedback.owner_id !== owner_id) {
    throw new NotFoundError('Laporan tidak ditemukan');
  }

  return feedback;
};

import type { Request, Response, NextFunction } from 'express';
import { verifyToken, JwtPayload } from '../utils/jwt';
import { sendUnauthorized } from '../utils/api-response';
import { handleError } from '../utils/app-error';
import { authenticateApiKey } from '../services/api-keys/service';

// extend Request agar bisa akses req.user di controller
declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

/** Halaman terbuka yang hasilnya lebih tepat kalau pembacanya sudah masuk */
export const authenticateIfPresent = (req: Request, res: Response, next: NextFunction): Promise<void> | void => (req.headers.authorization ? authenticate(req, res, next) : next());

/** Login Luma (Bearer), atau x-api-key dari aplikasi luar yang izinnya diperiksa per router (req.baseUrl) */
export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  const apiKey = req.get('x-api-key')?.trim();

  if (!authHeader && apiKey) {
    try {
      req.user = await authenticateApiKey(apiKey, req);
    } catch (err) {
      handleError(err, res);
      return;
    }
    next();
    return;
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    sendUnauthorized(res, 'Token tidak ditemukan', [
      { field: 'authorization', message: 'Header Authorization dengan Bearer token wajib disertakan' },
    ]);
    return;
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = verifyToken(token!);
    req.user = decoded;
    next();
  } catch (err: unknown) {
    const isExpired = err instanceof Error && err.message === 'jwt expired';
    sendUnauthorized(res, isExpired ? 'Token sudah expired' : 'Token tidak valid', [
      { field: 'token', message: isExpired ? 'Silakan login kembali' : 'Token tidak valid atau telah dimanipulasi' },
    ]);
  }
};

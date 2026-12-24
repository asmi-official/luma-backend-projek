import type { NextFunction, Request, Response } from 'express';
import { forwardToLumaMcp } from '../../clients/luma-mcp';
import { AppError } from '../../utils/app-error';
import logger from '../../config/logger';
import { getPublicBaseUrl } from '../../utils/public-url';
import { issueTokenService, OAuthError, registerClientService, startAuthorizationService } from './oauth';
import { authenticateMcpCaller, getMcpUrl, MCP_PATH } from './service';

const RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;

/** Balasan untuk aplikasi AI memakai bentuk error OAuth, bukan bentuk balasan /api */
const sendOAuthError = (err: unknown, res: Response): void => {
  if (!(err instanceof AppError)) logger.error(`Luma MCP: ${err instanceof Error ? err.message : String(err)}`);
  const status = err instanceof AppError ? err.statusCode : 500;
  res.status(status).json({
    error: err instanceof OAuthError ? err.code : 'server_error',
    error_description: err instanceof AppError ? err.message : 'Terjadi kesalahan pada server',
  });
};

/** Semua alamat di metadata dibangun dari alamat publik, jadi tanpa itu login tidak bisa dipakai */
export const requirePublicUrl = (_req: Request, res: Response, next: NextFunction): void => {
  if (getPublicBaseUrl()) return next();
  sendOAuthError(new AppError('Alamat publik HTTPS backend belum diatur', 503), res);
};

export const resourceMetadata = (_req: Request, res: Response): void => {
  res.json({
    resource: getMcpUrl(),
    authorization_servers: [getPublicBaseUrl()],
    bearer_methods_supported: ['header'],
    resource_name: 'Luma MCP',
  });
};

export const authorizationServerMetadata = (_req: Request, res: Response): void => {
  const base = getPublicBaseUrl();
  res.json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
  });
};

export const registerClient = (req: Request, res: Response): void => {
  try {
    res.status(201).json(registerClientService(req.body ?? {}));
  } catch (err) {
    sendOAuthError(err, res);
  }
};

export const authorize = (req: Request, res: Response): void => {
  try {
    res.redirect(startAuthorizationService(req.query));
  } catch (err) {
    // dibuka di browser. Tidak dikembalikan ke redirect_uri, karena alamat itu ditentukan pengirim permintaan
    res.status(err instanceof AppError ? err.statusCode : 500).type('text/plain').send(err instanceof AppError ? err.message : 'Terjadi kesalahan');
  }
};

export const issueToken = async (req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store').json(await issueTokenService(req.body ?? {}));
  } catch (err) {
    sendOAuthError(err, res);
  }
};

/** Key boleh lewat X-Api-Key atau Authorization: Bearer; token login selalu lewat Bearer */
const credentialOf = (req: Request): string | undefined =>
  req.get('x-api-key')?.trim() || /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '')?.[1];

export const handleMcp = async (req: Request, res: Response): Promise<void> => {
  try {
    const caller = await authenticateMcpCaller(credentialOf(req));
    if (!caller) {
      // petunjuk ini yang membuat Claude dan ChatGPT membuka halaman login Luma
      const base = getPublicBaseUrl();
      res.set('WWW-Authenticate', `Bearer${base ? ` resource_metadata="${base}${RESOURCE_METADATA_PATH}"` : ''}`);
      res.status(401).json({ error: 'invalid_token', error_description: 'Login Luma atau x-api-key tidak berlaku' });
      return;
    }
    if (req.method !== 'POST') {
      // luma-mcp tidak menyimpan sesi, jadi tidak ada yang bisa dibuka (GET) atau ditutup (DELETE)
      res.set('Allow', 'POST').status(405).end();
      return;
    }
    const reply = await forwardToLumaMcp(req.body, req.headers, caller);
    if (reply.contentType) res.set('Content-Type', reply.contentType);
    res.status(reply.status).send(reply.body);
  } catch (err) {
    sendOAuthError(err, res);
  }
};

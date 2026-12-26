import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { AccessClaims, AuthorizationClaims, ClientClaims, CodeClaims, RefreshClaims } from './types';

interface TokenClaims {
  client: ClientClaims;
  authorization: AuthorizationClaims;
  code: CodeClaims;
  access: AccessClaims;
  refresh: RefreshClaims;
  api: AccessClaims;
}

export const CODE_TTL_SECONDS = 120;
export const ACCESS_TTL_SECONDS = 60 * 60;
// tiket internal: AI memanggil /api lewat backend ini sendiri, tidak pernah dikirim ke luar
const API_TICKET_TTL_SECONDS = 60;
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

// client_id tidak kedaluwarsa: aplikasi AI menyimpannya selama masih terpasang
const TTL_SECONDS: Record<keyof TokenClaims, number | null> = {
  client: null,
  authorization: 10 * 60,
  code: CODE_TTL_SECONDS,
  access: ACCESS_TTL_SECONDS,
  refresh: REFRESH_TTL_SECONDS,
  api: API_TICKET_TTL_SECONDS,
};

const ISSUER = 'luma-mcp-login';

// kuncinya turunan JWT_SECRET, bukan JWT_SECRET itu sendiri, supaya token untuk AI tidak pernah laku di /api
const signingKey = () => crypto.createHmac('sha256', process.env.JWT_SECRET!).update(ISSUER).digest('hex');

export const hashSecret = (secret: string): string => crypto.createHash('sha256').update(secret).digest('hex');

/** Token bertanda tangan. Jenisnya ikut ditandatangani, jadi kode tidak bisa dipakai sebagai access token, dst. */
export const signMcpToken = <K extends keyof TokenClaims>(kind: K, claims: TokenClaims[K]): string => {
  const ttl = TTL_SECONDS[kind];
  return jwt.sign(claims, signingKey(), {
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: kind,
    jwtid: crypto.randomUUID(),
    ...(ttl && { expiresIn: ttl }),
  });
};

/** Isi token, atau null kalau palsu, kedaluwarsa, atau jenisnya lain */
export const readMcpToken = <K extends keyof TokenClaims>(kind: K, token: unknown): TokenClaims[K] | null => {
  if (typeof token !== 'string') return null;
  try {
    return jwt.verify(token, signingKey(), { algorithms: ['HS256'], issuer: ISSUER, audience: kind }) as unknown as TokenClaims[K];
  } catch {
    return null;
  }
};

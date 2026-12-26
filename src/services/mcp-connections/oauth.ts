import crypto from 'crypto';
import type { JwtPayload } from '../../utils/jwt';
import { AppError, invalid } from '../../utils/app-error';
import { moduleOptions } from '../api-keys/access';
import { createConnection, deleteExpiredConnections, rotateSecret } from './repository';
import { getMcpUrl, ownerOf, parseMcpAccess } from './service';
import {
  ACCESS_TTL_SECONDS,
  CODE_TTL_SECONDS,
  hashSecret,
  readMcpToken,
  REFRESH_TTL_SECONDS,
  signMcpToken,
} from './tokens';
import type { ClientClaims, DecideAuthorizationInput } from './types';

/**
 * Login Luma untuk aplikasi AI (OAuth 2.1 dengan PKCE, seperti yang diminta spesifikasi MCP):
 *   register → authorize → halaman Izinkan di frontend → decide → token
 * client_id dan permintaan izin berupa token bertanda tangan, jadi tidak perlu tabel sendiri.
 */

const CONSENT_PAGE = '/hubungkan-ai';
const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 500;
const MAX_STATE_LENGTH = 2000;
const CLIENT_NAME_MAX_LENGTH = 60;
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Error dengan kode baku OAuth, yang dibaca oleh aplikasi AI */
export class OAuthError extends AppError {
  constructor(public code: string, message: string) {
    super(message, 400);
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const secondsFromNow = (seconds: number) => new Date(Date.now() + seconds * 1000);

const isLoopback = (url: URL) => url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname);

/** https, atau http di komputer user sendiri (Claude Code). Skema lain seperti javascript: tidak pernah diterima */
const isAllowedRedirect = (uri: unknown): uri is string => {
  if (typeof uri !== 'string' || uri.length > MAX_URI_LENGTH || !URL.canParse(uri)) return false;
  const url = new URL(uri);
  return !url.hash && !url.username && !url.password && (url.protocol === 'https:' || isLoopback(url));
};

/** Port alamat lokal boleh berbeda dari yang didaftarkan (RFC 8252), selain itu harus sama persis */
const matchesRedirect = (registered: string, requested: string): boolean => {
  if (registered === requested) return true;
  const [a, b] = [new URL(registered), new URL(requested)];
  return isLoopback(a) && isLoopback(b) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
};

export const registerClientService = (body: Record<string, unknown>) => {
  const redirect_uris: unknown[] = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (redirect_uris.length === 0 || redirect_uris.length > MAX_REDIRECT_URIS || !redirect_uris.every(isAllowedRedirect)) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uris harus berupa alamat https atau localhost');
  }
  const client: ClientClaims = {
    client_name: text(body.client_name).trim().slice(0, CLIENT_NAME_MAX_LENGTH) || 'Aplikasi AI',
    redirect_uris,
  };
  return {
    client_id: signMcpToken('client', client),
    client_id_issued_at: Math.floor(Date.now() / 1000),
    ...client,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
};

const assertResource = (resource: unknown) => {
  if (resource && text(resource).replace(/\/+$/, '') !== getMcpUrl()) {
    throw new OAuthError('invalid_target', 'resource bukan alamat Luma MCP');
  }
};

/** Memeriksa permintaan izin, lalu memberi alamat halaman Izinkan di frontend */
export const startAuthorizationService = (query: Record<string, unknown>): string => {
  const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '');
  if (!frontendUrl) throw new AppError('FRONTEND_URL belum diatur di server', 503);

  const client = readMcpToken('client', query.client_id);
  if (!client) throw new OAuthError('invalid_client', 'Aplikasi AI ini belum terdaftar. Hapus lalu tambahkan lagi sambungannya.');

  const redirect_uri = query.redirect_uri;
  if (!isAllowedRedirect(redirect_uri) || !client.redirect_uris.some((uri) => matchesRedirect(uri, redirect_uri))) {
    throw new OAuthError('invalid_request', 'redirect_uri tidak terdaftar untuk aplikasi ini');
  }
  if (query.response_type !== 'code') throw new OAuthError('unsupported_response_type', 'response_type harus code');
  const code_challenge = text(query.code_challenge);
  if (query.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(code_challenge)) {
    throw new OAuthError('invalid_request', 'PKCE S256 wajib dipakai');
  }
  assertResource(query.resource);
  const state = text(query.state);
  if (state.length > MAX_STATE_LENGTH) throw new OAuthError('invalid_request', 'state terlalu panjang');

  const request = signMcpToken('authorization', {
    client_name: client.client_name,
    client_hash: hashSecret(text(query.client_id)),
    redirect_uri,
    code_challenge,
    ...(state && { state }),
  });
  return `${frontendUrl}${CONSENT_PAGE}?request=${request}`;
};

const readAuthorization = (request: unknown) => {
  const claims = readMcpToken('authorization', request);
  if (!claims) throw invalid('request', 'Permintaan ini sudah kedaluwarsa. Ulangi dari aplikasi AI-mu.');
  return claims;
};

/** Yang ditampilkan di halaman Izinkan. Nama aplikasi ditulis pendaftarnya sendiri, jadi alamat tujuannya ikut tampil */
export const getAuthorizationService = (request: unknown, requester: JwtPayload) => {
  const { client_name, redirect_uri } = readAuthorization(request);
  const url = new URL(redirect_uri);
  return { client_name, redirect_host: url.host, is_local: isLoopback(url), account_email: requester.email, modules: moduleOptions() };
};

/** Owner menekan Izinkan atau Tolak → alamat untuk kembali ke aplikasi AI */
export const decideAuthorizationService = async (input: DecideAuthorizationInput, requester: JwtPayload) => {
  const { client_name, client_hash, redirect_uri, code_challenge, state } = readAuthorization(input.request);
  const back = new URL(redirect_uri);
  if (state) back.searchParams.set('state', state);
  if (input.allow !== true) {
    back.searchParams.set('error', 'access_denied');
    return { redirect_url: back.toString() };
  }

  const owner_id = ownerOf(requester);
  const access = parseMcpAccess(input.modules);
  await deleteExpiredConnections(owner_id);
  const connection_id = crypto.randomUUID();
  const code = signMcpToken('code', { connection_id, client_hash, redirect_uri, code_challenge });
  await createConnection({
    id: connection_id,
    name: client_name,
    type: 'login',
    secret_hash: hashSecret(code),
    access,
    expires_at: secondsFromNow(CODE_TTL_SECONDS),
    user_id: requester.user_id,
    owner_id,
    created_by: requester.email,
    updated_by: requester.email,
  });
  back.searchParams.set('code', code);
  return { redirect_url: back.toString() };
};

/** Menukar kode atau refresh token (sekali pakai) dengan sepasang token baru */
const issueTokens = async (used: string, connection_id: string, client_hash: string) => {
  const refresh_token = signMcpToken('refresh', { connection_id, client_hash });
  const rotated = await rotateSecret(connection_id, hashSecret(used), hashSecret(refresh_token), secondsFromNow(REFRESH_TTL_SECONDS));
  if (!rotated) throw new OAuthError('invalid_grant', 'Kode atau refresh token sudah tidak berlaku');
  return {
    access_token: signMcpToken('access', { connection_id }),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token,
  };
};

const exchangeCode = async (body: Record<string, unknown>) => {
  const claims = readMcpToken('code', body.code);
  const challenge = crypto.createHash('sha256').update(text(body.code_verifier)).digest('base64url');
  if (
    !claims ||
    claims.client_hash !== hashSecret(text(body.client_id)) ||
    claims.redirect_uri !== body.redirect_uri ||
    claims.code_challenge !== challenge
  ) {
    throw new OAuthError('invalid_grant', 'Kode tidak berlaku');
  }
  return issueTokens(text(body.code), claims.connection_id, claims.client_hash);
};

const refresh = async (body: Record<string, unknown>) => {
  const claims = readMcpToken('refresh', body.refresh_token);
  if (!claims || claims.client_hash !== hashSecret(text(body.client_id))) {
    throw new OAuthError('invalid_grant', 'Refresh token tidak berlaku');
  }
  return issueTokens(text(body.refresh_token), claims.connection_id, claims.client_hash);
};

export const issueTokenService = async (body: Record<string, unknown>) => {
  assertResource(body.resource);
  if (body.grant_type === 'authorization_code') return exchangeCode(body);
  if (body.grant_type === 'refresh_token') return refresh(body);
  throw new OAuthError('unsupported_grant_type', 'grant_type harus authorization_code atau refresh_token');
};

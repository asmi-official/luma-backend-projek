import type { Transaction } from 'sequelize';
import { fireClaudeRoutine, routineIdOf } from '../../clients/claude-routine';
import { AppError, invalid, NotFoundError } from '../../utils/app-error';
import { decrypt, encrypt } from '../../utils/encryption';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { mcpAccessOf } from '../api-keys/access';
import type McpConnection from './model';
import { findMcpConnectionById, findMcpConnectionsByOwner, findMcpConnectionWithToken, updateCallback } from './repository';
import { ownerOf } from './service';
import type { UpdateCallbackInput } from './types';

/** Memanggil AI yang tersambung, supaya ia mengerjakan konten tanpa diminta lewat chat */

const MAX_TOKEN_LENGTH = 500;

/** Boleh dipilih sebagai pembuat konten. Yang tidak bisa dipanggil menunggu Owner menyuruhnya lewat chat */
const canMakeContent = (connection: McpConnection): boolean => mcpAccessOf(connection).modules.marketing === 'write';

const parseCallback = ({ url, token }: UpdateCallbackInput) => {
  const callback_id = typeof url === 'string' ? routineIdOf(url) : null;
  if (!callback_id) throw invalid('url', 'Alamat panggilan tidak cocok. Salin "Fire URL" dari tugas terjadwal di Claude.');
  const secret = typeof token === 'string' ? token.trim() : '';
  if (!secret) throw invalid('token', 'Token wajib diisi');
  if (secret.length > MAX_TOKEN_LENGTH || /\s/.test(secret)) throw invalid('token', 'Token tidak valid. Salin lagi dari Claude.');
  return { callback_id, callback_token: encrypt(secret) };
};

/** url kosong = AI ini tidak dipanggil lagi */
export const updateCallbackService = async (id: string, input: UpdateCallbackInput, requester: JwtPayload): Promise<void> => {
  const owner_id = ownerOf(requester);
  assertUuid(id, 'id', 'ID sambungan');
  const callback = input.url ? parseCallback(input) : { callback_id: null, callback_token: null };
  if (!(await updateCallback(id, owner_id, { ...callback, callback_error: null }, requester.email))) {
    throw new NotFoundError('Sambungan tidak ditemukan');
  }
};

/** AI yang bisa dipilih di "Dibuat oleh" */
export const listContentMakers = async (owner_id: string) =>
  (await findMcpConnectionsByOwner(owner_id)).filter(canMakeContent).map(({ id, name, callback_id }) => ({ id, name, has_callback: callback_id !== null }));

/** Pilihan "Dibuat oleh" dari form; keduanya kosong = AI Luma */
export const resolveContentMaker = async (
  input: { mcp_connection_id?: unknown; is_manual?: unknown },
  owner_id: string,
  media_type: string,
  t?: Transaction
): Promise<{ mcp_connection_id: string | null; is_manual: boolean }> => {
  const { mcp_connection_id: id } = input;
  const is_manual = input.is_manual === true;
  if (!id && !is_manual) return { mcp_connection_id: null, is_manual };
  if (media_type === 'video') throw invalid('mcp_connection_id', 'Video hanya bisa dibuat AI Luma');
  if (is_manual) return { mcp_connection_id: null, is_manual };
  assertUuid(id, 'mcp_connection_id', 'Pembuat konten');
  const connection = await findMcpConnectionById(id as string, t);
  if (!connection || connection.owner_id !== owner_id || !canMakeContent(connection)) {
    throw invalid('mcp_connection_id', 'AI ini belum boleh membuat konten. Pilih Baca & ubah untuk Pemasaran di menu Luma MCP.');
  }
  return { mcp_connection_id: connection.id, is_manual };
};

/** Sebab gagalnya; null = AI sudah dipanggil, atau memang menunggu disuruh Owner lewat chat */
export const callContentMaker = async (id: string, text: string): Promise<string | null> => {
  const connection = await findMcpConnectionWithToken(id);
  if (!connection || !canMakeContent(connection)) return 'AI ini sudah tidak boleh membuat konten.';
  if (!connection.callback_id || !connection.callback_token) return null;
  try {
    await fireClaudeRoutine(connection.callback_id, decrypt(connection.callback_token), text);
    return null;
  } catch (err) {
    return err instanceof AppError ? err.message : 'Token panggilan tidak bisa dibaca. Simpan lagi tokennya.';
  }
};

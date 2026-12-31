import type { IncomingHttpHeaders } from 'http';
import { forwardToLumaMcp, type LumaMcpReply } from '../../clients/luma-mcp';
import { CONTENT_COMMAND, getLumaPrompt, listLumaPrompts } from './prompts';
import { isLumaTool, listLumaTools, runLumaTool } from './tools';
import type { McpCaller } from './types';

/** Satu pesan JSON-RPC dari aplikasi AI */
interface McpMessage {
  id?: string | number | null;
  method?: string;
  params?: { name?: unknown; arguments?: unknown; cursor?: unknown };
}

interface McpAnswer {
  result?: { tools?: unknown[]; instructions?: string; capabilities?: object };
}

const INVALID_PARAMS = -32602;

const INSTRUCTIONS =
  '\n\nLuma API tools: luma_api_endpoints shows what this connection may read and change; luma_api_write appears only when the Owner allowed ' +
  'changes in Luma. Never claim something was changed or posted unless the tool confirmed it. For social media content you can design the images ' +
  'yourself as SVG (luma_preview_images, then luma_post_images) instead of using the image AI connected to Luma. To evaluate how posts ' +
  'performed, start with luma_content_evaluation: it gives the same data and prompt as Luma\'s own evaluation. When the user sends ' +
  `${CONTENT_COMMAND}, start with luma_content_requests.`;

const jsonReply = (body: unknown): LumaMcpReply => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** Jawaban luma-mcp bisa berupa JSON biasa atau satu event stream berisi JSON itu */
const readAnswer = ({ contentType, body }: LumaMcpReply): McpAnswer | null => {
  const events = body.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice('data:'.length));
  const candidates = contentType?.includes('text/event-stream') ? events : [body];
  for (const text of candidates) {
    try {
      const answer = JSON.parse(text) as McpAnswer;
      if (answer.result) return answer;
    } catch {
      // bukan JSON: dibiarkan, jawaban aslinya diteruskan apa adanya
    }
  }
  return null;
};

const withLumaTools = (reply: LumaMcpReply, message: McpMessage, caller: McpCaller): LumaMcpReply => {
  const answer = readAnswer(reply);
  if (!answer?.result) return reply;
  if (message.method === 'initialize') {
    const { capabilities, instructions = '' } = answer.result;
    return jsonReply({
      ...answer,
      result: { ...answer.result, capabilities: { ...capabilities, prompts: {} }, instructions: `${instructions}${INSTRUCTIONS}` },
    });
  }
  return jsonReply({ ...answer, result: { ...answer.result, tools: [...(answer.result.tools ?? []), ...listLumaTools(caller)] } });
};

// luma-mcp tidak punya perintah sendiri, jadi daftarnya cukup dari sini
const answerPrompt = (message: McpMessage, caller: McpCaller): LumaMcpReply => {
  const reply = { jsonrpc: '2.0', id: message.id ?? null };
  if (message.method === 'prompts/list') return jsonReply({ ...reply, result: { prompts: listLumaPrompts(caller) } });
  try {
    return jsonReply({ ...reply, result: getLumaPrompt(message.params?.name, caller) });
  } catch (err) {
    return jsonReply({ ...reply, error: { code: INVALID_PARAMS, message: (err as Error).message } });
  }
};

/** Tool dan perintah milik backend dijawab di sini, sisanya diteruskan ke luma-mcp */
export const answerMcpMessage = async (body: unknown, headers: IncomingHttpHeaders, caller: McpCaller): Promise<LumaMcpReply> => {
  const message = (body ?? {}) as McpMessage;
  if (message.method === 'tools/call' && isLumaTool(message.params?.name)) {
    const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
    const result = await runLumaTool(message.params!.name as string, args, caller);
    return jsonReply({ jsonrpc: '2.0', id: message.id ?? null, result });
  }
  if (message.method === 'prompts/list' || message.method === 'prompts/get') return answerPrompt(message, caller);
  const reply = await forwardToLumaMcp(body, headers, caller);
  const isFirstToolPage = message.method === 'tools/list' && !message.params?.cursor;
  return message.method === 'initialize' || isFirstToolPage ? withLumaTools(reply, message, caller) : reply;
};

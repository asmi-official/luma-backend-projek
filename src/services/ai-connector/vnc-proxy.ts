import http, { type IncomingMessage, type Server } from 'http';
import https from 'https';
import type { Duplex } from 'stream';
import logger from '../../config/logger';
import { aiLoginScreenUrl } from '../../clients/middleware-ai';

// alamat layar login Gemini (noVNC) di sisi Luma; diteruskan ke /api/ai/login/vnc di middleware
export const AI_LOGIN_SCREEN_PATH = '/api/ai-connector/login/vnc';

// header WebSocket dari browser yang perlu sampai ke middleware
const FORWARDED_HEADERS = ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions'];

const reject = (socket: Duplex, status: number, message: string): void => {
  socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
};

/**
 * Meneruskan WebSocket layar login Gemini dari browser ke middleware.
 *
 * Browser tidak bisa mengirim header Authorization di WebSocket, jadi aksesnya lewat
 * tiket sekali pakai yang didapat dari POST /api/ai-connector/login (sudah lewat authenticate).
 * Middleware sendiri yang memeriksa tiketnya; key middleware tidak ikut dikirim ke sini.
 */
const proxyLoginScreen = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
  const ticket = new URL(req.url ?? '', 'http://luma').searchParams.get('ticket');
  if (!ticket) {
    reject(socket, 400, 'Bad Request');
    return;
  }

  let target: URL;
  try {
    target = aiLoginScreenUrl(ticket);
  } catch {
    reject(socket, 503, 'Service Unavailable');
    return;
  }

  const headers: Record<string, string> = { connection: 'Upgrade', upgrade: 'websocket', host: target.host };
  for (const name of FORWARDED_HEADERS) {
    const value = req.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }

  const client = target.protocol === 'https:' ? https : http;
  const upstream = client.request(target, { method: 'GET', headers });

  upstream.on('upgrade', (res, upstreamSocket, upstreamHead) => {
    // balas 101 ke browser dengan header persis dari middleware
    const lines = [`HTTP/1.1 101 ${res.statusMessage ?? 'Switching Protocols'}`];
    for (let i = 0; i < res.rawHeaders.length; i += 2) lines.push(`${res.rawHeaders[i]}: ${res.rawHeaders[i + 1]}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);

    if (upstreamHead.length > 0) socket.write(upstreamHead);
    if (head.length > 0) upstreamSocket.write(head);

    upstreamSocket.on('error', () => socket.destroy());
    socket.on('error', () => upstreamSocket.destroy());
    upstreamSocket.pipe(socket).pipe(upstreamSocket);
  });

  // middleware menolak (mis. tiket kedaluwarsa = 403): teruskan statusnya
  upstream.on('response', (res) => {
    reject(socket, res.statusCode ?? 502, res.statusMessage ?? 'Bad Gateway');
    res.resume();
  });

  upstream.on('error', (err) => {
    logger.error(`[ai-connector] layar login gagal tersambung ke middleware: ${err.message}`);
    reject(socket, 502, 'Bad Gateway');
  });

  upstream.end();
};

// dipasang sekali setelah server jalan (lihat src/index.ts)
export const attachAILoginScreenProxy = (server: Server): void => {
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url ?? '').split('?')[0];
    if (path === AI_LOGIN_SCREEN_PATH) {
      proxyLoginScreen(req, socket, head);
      return;
    }
    // tidak ada WebSocket lain di Luma
    socket.destroy();
  });
};

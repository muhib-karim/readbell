import net from 'node:net';
import tls from 'node:tls';
import {
  buildPlainMime,
  type EmailSendResult,
  type EmailTransport,
  type OutboundEmail,
} from './core/email-transport.js';

export interface SmtpConfig {
  host: string;
  port: number;
  secure?: boolean;
  username?: string;
  password?: string;
  from: string;
  timeoutMs?: number;
  allowInsecureAuth?: boolean;
}

function readSmtpResponse(socket: net.Socket | tls.TLSSocket): Promise<{ code: number; lines: string[] }> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let settled = false;
    const lines: string[] = [];
    const finish = (err?: Error, res?: { code: number; lines: string[] }) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) {
        socket.destroy();
        reject(err);
      } else if (res) {
        resolve(res);
      }
    };
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      while (true) {
        const nl = buffer.indexOf('\n');
        if (nl === -1) break;
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        lines.push(line);
        if (/^\d{3} /.test(line)) {
          finish(undefined, { code: Number(line.slice(0, 3)), lines });
          return;
        }
      }
    };
    const onErr = (err: Error) => finish(err);
    const onTimeout = () => finish(new Error('SMTP socket timeout'));
    const onClose = () => finish(new Error('SMTP socket closed before response completed'));
    const onEnd = () => finish(new Error('SMTP socket ended before response completed'));
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onErr);
      socket.off('timeout', onTimeout);
      socket.off('close', onClose);
      socket.off('end', onEnd);
    };
    socket.on('data', onData);
    socket.on('error', onErr);
    socket.on('timeout', onTimeout);
    socket.on('close', onClose);
    socket.on('end', onEnd);
  });
}

async function cmd(
  socket: net.Socket | tls.TLSSocket,
  line: string,
  expectedCodes: number[]
): Promise<{ code: number; lines: string[] }> {
  const wait = readSmtpResponse(socket);
  socket.write(line + '\r\n');
  const res = await wait;
  if (!expectedCodes.includes(res.code)) {
    throw new Error(`SMTP rejected "${line.split(' ')[0]}": ${res.lines.join(' | ')}`);
  }
  return res;
}

function extractAddress(addr: string): string {
  const match = addr.match(/<([^>]+)>/);
  return (match ? match[1]! : addr).replace(/[\r\n]+/g, '').trim();
}

function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === '127.0.0.1' ||
    normalized === 'localhost' ||
    normalized === '::1'
  );
}

function waitForSocketEvent(
  s: net.Socket | tls.TLSSocket,
  readyEvent: 'connect' | 'secureConnect',
  timeoutMs: number
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      s.off(readyEvent, onReady);
      s.off('error', onError);
      s.off('timeout', onTimeout);
      s.off('close', onClose);
      s.off('end', onEnd);
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      s.destroy();
      reject(err);
    };
    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = (err: Error) => fail(err);
    const onTimeout = () => fail(new Error(`SMTP ${readyEvent} timeout`));
    const onClose = () => fail(new Error(`SMTP socket closed during ${readyEvent}`));
    const onEnd = () => fail(new Error(`SMTP socket ended during ${readyEvent}`));
    s.setTimeout(timeoutMs);
    s.once(readyEvent, onReady);
    s.once('error', onError);
    s.once('timeout', onTimeout);
    s.once('close', onClose);
    s.once('end', onEnd);
  });
}

export function createNodeSmtpTransport(config: SmtpConfig): EmailTransport {
  const timeoutMs = config.timeoutMs ?? 8000;
  return {
    provider: 'smtp',
    async send(msg: OutboundEmail): Promise<EmailSendResult> {
      let socket: net.Socket | tls.TLSSocket | null = null;
      let isTls = Boolean(config.secure);
      try {
        const s = config.secure
          ? tls.connect({ host: config.host, port: config.port, servername: config.host })
          : net.connect({ host: config.host, port: config.port });
        socket = s;
        await waitForSocketEvent(s, config.secure ? 'secureConnect' : 'connect', timeoutMs);

        const greet = await readSmtpResponse(socket);
        if (greet.code !== 220) {
          throw new Error(`SMTP greeting failed: ${greet.lines.join(' ')}`);
        }

        const ehlo = await cmd(socket, 'EHLO readbell.local', [250]);
        const caps = ehlo.lines.join('\n').toUpperCase();

        if (!config.secure && caps.includes('STARTTLS') && socket instanceof net.Socket) {
          await cmd(socket, 'STARTTLS', [220]);
          const plain = socket;
          const tlsSock = tls.connect({ socket: plain, servername: config.host });
          socket = tlsSock;
          await waitForSocketEvent(tlsSock, 'secureConnect', timeoutMs);
          isTls = true;
          await cmd(socket, 'EHLO readbell.local', [250]);
        }

        if (config.username && config.password) {
          if (!isTls && !config.allowInsecureAuth && !isLoopbackHost(config.host)) {
            throw new Error(
              'Refusing SMTP AUTH PLAIN over unencrypted connection (enable TLS/STARTTLS or set allowInsecureAuth: true)'
            );
          }
          const authToken = Buffer.from(`\0${config.username}\0${config.password}`, 'utf8').toString('base64');
          await cmd(socket, `AUTH PLAIN ${authToken}`, [235]);
        }

        await cmd(socket, `MAIL FROM:<${extractAddress(config.from)}>`, [250]);
        await cmd(socket, `RCPT TO:<${extractAddress(msg.to)}>`, [250, 251]);
        await cmd(socket, 'DATA', [354]);

        const mime = buildPlainMime(config.from, msg)
          .replace(/\r?\n/g, '\r\n')
          .split('\r\n')
          .map((line) => (line.startsWith('.') ? `.${line}` : line))
          .join('\r\n');
        const waitData = readSmtpResponse(socket);
        socket.write(`${mime}\r\n.\r\n`);
        const dataRes = await waitData;
        if (dataRes.code !== 250) {
          throw new Error(`SMTP DATA failed: ${dataRes.lines.join(' ')}`);
        }

        await cmd(socket, 'QUIT', [221]).catch(() => undefined);
        return { ok: true, status: 250 };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'SMTP delivery failed',
        };
      } finally {
        socket?.destroy();
      }
    },
  };
}

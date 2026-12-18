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
}

function readSmtpResponse(socket: net.Socket | tls.TLSSocket): Promise<{ code: number; lines: string[] }> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const lines: string[] = [];
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      while (true) {
        const nl = buffer.indexOf('\n');
        if (nl === -1) break;
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        lines.push(line);
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), lines });
          return;
        }
      }
    };
    const onErr = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onTimeout = () => {
      cleanup();
      reject(new Error('SMTP socket timeout'));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onErr);
      socket.off('timeout', onTimeout);
    };
    socket.on('data', onData);
    socket.on('error', onErr);
    socket.on('timeout', onTimeout);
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
  return (match ? match[1]! : addr).trim();
}

export function createNodeSmtpTransport(config: SmtpConfig): EmailTransport {
  const timeoutMs = config.timeoutMs ?? 8000;
  return {
    provider: 'smtp',
    async send(msg: OutboundEmail): Promise<EmailSendResult> {
      let socket: net.Socket | tls.TLSSocket | null = null;
      try {
        socket = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
          const s = config.secure
            ? tls.connect({ host: config.host, port: config.port, servername: config.host })
            : net.connect({ host: config.host, port: config.port });
          s.setTimeout(timeoutMs);
          s.once('error', reject);
          s.once(config.secure ? 'secureConnect' : 'connect', () => {
            s.off('error', reject);
            resolve(s);
          });
        });

        const greet = await readSmtpResponse(socket);
        if (greet.code !== 220) {
          throw new Error(`SMTP greeting failed: ${greet.lines.join(' ')}`);
        }

        const ehlo = await cmd(socket, 'EHLO readbell.local', [250]);
        const caps = ehlo.lines.join('\n').toUpperCase();

        if (!config.secure && caps.includes('STARTTLS') && socket instanceof net.Socket) {
          await cmd(socket, 'STARTTLS', [220]);
          const plain = socket;
          socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
            const tlsSock = tls.connect({ socket: plain, servername: config.host });
            tlsSock.setTimeout(timeoutMs);
            tlsSock.once('error', reject);
            tlsSock.once('secureConnect', () => {
              tlsSock.off('error', reject);
              resolve(tlsSock);
            });
          });
          await cmd(socket, 'EHLO readbell.local', [250]);
        }

        if (config.username && config.password) {
          const authToken = Buffer.from(`\0${config.username}\0${config.password}`, 'utf8').toString('base64');
          await cmd(socket, `AUTH PLAIN ${authToken}`, [235]);
        }

        await cmd(socket, `MAIL FROM:<${extractAddress(config.from)}>`, [250]);
        await cmd(socket, `RCPT TO:<${extractAddress(msg.to)}>`, [250, 251]);
        await cmd(socket, 'DATA', [354]);

        const mime = buildPlainMime(config.from, msg)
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

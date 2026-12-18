import net from 'node:net';
import tls from 'node:tls';

export interface EmailDigestMessage {
  to: string;
  from: string;
  subject: string;
  text: string;
}

export interface EmailDigestTransport {
  readonly kind: 'smtp' | 'custom';
  send(message: EmailDigestMessage): Promise<void>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from: string;
  timeoutMs?: number;
}

function readSmtpResponse(socket: net.Socket | tls.TLSSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/).filter((l) => l.length > 0);
      const last = lines[lines.length - 1];
      if (last && /^\d{3} /.test(last)) {
        cleanup();
        resolve(buffer);
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('SMTP connection closed unexpectedly'));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

async function sendCommand(
  socket: net.Socket | tls.TLSSocket,
  command: string,
  expectedPrefix: string,
): Promise<string> {
  socket.write(`${command}\r\n`);
  const resp = await readSmtpResponse(socket);
  if (!resp.trimStart().startsWith(expectedPrefix)) {
    throw new Error(`SMTP command failed (${command.split(' ')[0]}): ${resp.trim()}`);
  }
  return resp;
}

/**
 * Minimal, zero-dependency RFC 5321 SMTP email digest sender using Node built-in `net`/`tls`.
 * Supports optional AUTH LOGIN and implicit TLS (`secure: true`).
 */
export class SmtpEmailTransport implements EmailDigestTransport {
  readonly kind = 'smtp' as const;

  constructor(private readonly config: SmtpConfig) {}

  async send(message: EmailDigestMessage): Promise<void> {
    const timeoutMs = this.config.timeoutMs ?? 10_000;
    const socket: net.Socket | tls.TLSSocket = this.config.secure
      ? tls.connect({ host: this.config.host, port: this.config.port, timeout: timeoutMs })
      : net.connect({ host: this.config.host, port: this.config.port, timeout: timeoutMs });

    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('error', reject);
        socket.once('timeout', () => reject(new Error('SMTP connection timed out')));
      });

      const greeting = await readSmtpResponse(socket);
      if (!greeting.trimStart().startsWith('220')) {
        throw new Error(`Unexpected SMTP greeting: ${greeting.trim()}`);
      }

      await sendCommand(socket, 'EHLO yesson.local', '250');

      if (this.config.user && this.config.pass) {
        await sendCommand(socket, 'AUTH LOGIN', '334');
        await sendCommand(socket, Buffer.from(this.config.user).toString('base64'), '334');
        await sendCommand(socket, Buffer.from(this.config.pass).toString('base64'), '235');
      }

      await sendCommand(socket, `MAIL FROM:<${message.from}>`, '250');
      await sendCommand(socket, `RCPT TO:<${message.to}>`, '250');
      await sendCommand(socket, 'DATA', '354');

      const safeBody = message.text.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
      const payload = [
        `From: ${message.from}`,
        `To: ${message.to}`,
        `Subject: ${message.subject}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        '',
        safeBody,
        '.',
      ].join('\r\n');

      await sendCommand(socket, payload, '250');
      await sendCommand(socket, 'QUIT', '221').catch(() => undefined);
    } finally {
      socket.end();
      socket.destroy();
    }
  }
}

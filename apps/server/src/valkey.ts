import net from 'node:net';
import type { RedisOptions } from 'ioredis';

export interface ParsedValkeyConnectionConfig {
  host: string;
  port: number;
  options: RedisOptions;
}

/**
 * Parses a Valkey / Redis connection URL (`redis://` or `rediss://`) into
 * `ioredis` / `@hocuspocus/extension-redis` connection parameters.
 */
export function parseValkeyUrl(valkeyUrl: string): ParsedValkeyConnectionConfig {
  const parsed = new URL(valkeyUrl);
  const host = parsed.hostname || '127.0.0.1';
  const port = parsed.port ? Number(parsed.port) : 6379;
  const options: RedisOptions = {};

  if (parsed.username) {
    options.username = decodeURIComponent(parsed.username);
  }
  if (parsed.password) {
    options.password = decodeURIComponent(parsed.password);
  }
  if (parsed.pathname && parsed.pathname.length > 1) {
    const dbNum = Number(parsed.pathname.slice(1));
    if (Number.isInteger(dbNum) && dbNum >= 0) {
      options.db = dbNum;
    }
  }
  if (parsed.protocol === 'rediss:') {
    options.tls = {};
  }

  return { host, port, options };
}

export async function checkValkeyHealth(valkeyUrl: string, timeoutMs = 1_000): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(valkeyUrl);
  } catch {
    return false;
  }

  const host = parsed.hostname || '127.0.0.1';
  const port = parsed.port ? Number(parsed.port) : 6379;

  return new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.once('connect', () => {
      socket.write('*1\r\n$4\r\nPING\r\n');
    });
    socket.once('data', (chunk) => {
      finish(chunk.toString('utf8').includes('PONG'));
    });
  });
}

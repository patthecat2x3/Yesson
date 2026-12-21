import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NOTION_API_VERSIONS, type NotionApiVersion } from '@yesson/contracts';

export interface YessonCliConfig {
  baseUrl?: string;
  token?: string;
  notionVersion?: NotionApiVersion;
}

export function resolveCliConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env['YESSON_CONFIG_PATH'];
  if (override && override.trim().length > 0) {
    return path.resolve(override.trim());
  }
  return path.join(os.homedir(), '.yesson', 'config.json');
}

export async function loadCliConfig(
  env: NodeJS.ProcessEnv = process.env,
): Promise<YessonCliConfig> {
  const configPath = resolveCliConfigPath(env);
  try {
    const raw = await readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const config: YessonCliConfig = {};
    if (typeof parsed['baseUrl'] === 'string' && parsed['baseUrl'].trim().length > 0) {
      config.baseUrl = parsed['baseUrl'].trim();
    }
    if (typeof parsed['token'] === 'string' && parsed['token'].trim().length > 0) {
      config.token = parsed['token'].trim();
    }
    if (
      typeof parsed['notionVersion'] === 'string' &&
      (NOTION_API_VERSIONS as readonly string[]).includes(parsed['notionVersion'])
    ) {
      config.notionVersion = parsed['notionVersion'] as NotionApiVersion;
    }
    return config;
  } catch {
    return {};
  }
}

export async function saveCliConfig(
  config: YessonCliConfig,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const configPath = resolveCliConfigPath(env);
  await mkdir(path.dirname(configPath), { recursive: true });
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  if (process.platform !== 'win32') {
    await chmod(configPath, 0o600).catch(() => undefined);
  }
  return configPath;
}

export async function clearCliConfig(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const configPath = resolveCliConfigPath(env);
  await rm(configPath, { force: true });
}

export function redactToken(token: string | undefined): string | null {
  if (!token) return null;
  if (token.length <= 12) {
    return `${token.slice(0, 4)}***`;
  }
  return `${token.slice(0, 10)}...${token.slice(-4)}`;
}

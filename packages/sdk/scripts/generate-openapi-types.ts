import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument } from '@yesson/contracts';
import openapiTS, { astToString, type OpenAPI3 } from 'openapi-typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_PATH = path.resolve(__dirname, '../src/generated/openapi-types.ts');

export async function renderOpenApiTypesSource(): Promise<string> {
  const document = buildOpenApiDocument({ version: '0.1.0' });
  const ast = await openapiTS(document as unknown as OpenAPI3, {
    alphabetize: true,
  });
  const body = astToString(ast);
  const header = [
    '// AUTO-GENERATED from @yesson/contracts buildOpenApiDocument() — DO NOT EDIT DIRECTLY.',
    '// Regenerate with: pnpm --filter @yesson/sdk generate',
    '',
  ].join('\n');
  return `${header}${body}`;
}

async function main(): Promise<void> {
  const source = await renderOpenApiTypesSource();
  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, source, 'utf8');
  console.error(`[yesson-sdk] Generated OpenAPI TypeScript definitions at ${OUTPUT_PATH}`);
}

const isDirect =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirect) {
  main().catch((err) => {
    console.error('[yesson-sdk] OpenAPI type generation failed:', err);
    process.exit(1);
  });
}

/**
 * 개발 서버(`npm run dev`)·미리보기(`vite preview`)에서 /api/address/* 를 Pages Functions와 같은 코드로 처리합니다.
 * 키는 셸 환경 변수 또는 .dev.vars(JUSO_SEARCH_KEY, JUSO_COORD_KEY)에서 읽습니다. VITE_ 접두사가 아니므로 번들에 들어가지 않습니다.
 */
import { readFileSync, existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAddressRequest, RateLimiter, type AddressEnv } from './address';

function devVars(): Record<string, string> {
  if (!existsSync('.dev.vars')) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function addressApiPlugin() {
  const limiter = new RateLimiter(60, 60_000);
  const middleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const m = req.url?.match(/^\/api\/address\/(status|search|coord)(?:\?|$)/);
    if (!m) return next();
    const vars = devVars();
    const env: AddressEnv = {
      JUSO_SEARCH_KEY: process.env.JUSO_SEARCH_KEY ?? vars.JUSO_SEARCH_KEY,
      JUSO_COORD_KEY: process.env.JUSO_COORD_KEY ?? vars.JUSO_COORD_KEY,
      JUSO_SEARCH_URL: process.env.JUSO_SEARCH_URL ?? vars.JUSO_SEARCH_URL,
      JUSO_COORD_URL: process.env.JUSO_COORD_URL ?? vars.JUSO_COORD_URL,
      ADDRESS_REQUIRE_AUTH: 'false', // 개발 서버는 로컬에서만 동작
    };
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const request = new Request(`http://localhost${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
    });
    const response = await handleAddressRequest(m[1] as 'status' | 'search' | 'coord', request, env, { fetcher: (u, i) => fetch(u, i), limiter });
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(await response.text());
  };
  return {
    name: 'sauna-atlas-address-api',
    configureServer(server: { middlewares: { use(fn: typeof middleware): void } }) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server: { middlewares: { use(fn: typeof middleware): void } }) {
      server.middlewares.use(middleware);
    },
  };
}

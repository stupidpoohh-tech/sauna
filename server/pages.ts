/** Cloudflare Pages Functions 어댑터. 타입은 필요한 만큼만 직접 선언합니다(@cloudflare/workers-types 미사용). */
import { handleAddressRequest, sharedLimiter, type AddressEnv, type HandlerDeps } from './address';

export interface PagesContext {
  request: Request;
  env: AddressEnv;
  waitUntil(p: Promise<unknown>): void;
}

interface EdgeCache {
  match(req: Request): Promise<Response | undefined>;
  put(req: Request, res: Response): Promise<void>;
}

function edgeCache(ctx: PagesContext): HandlerDeps['cache'] {
  const c = (globalThis as { caches?: { default?: EdgeCache } }).caches?.default;
  if (!c) return undefined;
  const keyReq = (k: string) => new Request(`https://address-cache.sauna-atlas.invalid/${encodeURIComponent(k)}`);
  return {
    async get(k) {
      const r = await c.match(keyReq(k));
      return r ? r.json() : undefined;
    },
    async put(k, v, ttl) {
      ctx.waitUntil(c.put(keyReq(k), new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttl}` } })));
    },
  };
}

export function pagesHandler(kind: 'status' | 'search' | 'coord') {
  return (ctx: PagesContext) => handleAddressRequest(kind, ctx.request, ctx.env, { fetcher: (u, i) => fetch(u, i), limiter: sharedLimiter, cache: edgeCache(ctx) });
}

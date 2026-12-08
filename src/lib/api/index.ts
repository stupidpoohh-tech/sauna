import { config } from '../config';
import { LocalApi } from './localApi';
import { SupabaseApi } from './supabaseApi';
import type { AtlasApi } from './types';

export * from './types';

function createApi(): AtlasApi | null {
  if (config.mode === 'supabase') return new SupabaseApi();
  if (config.mode === 'local') return new LocalApi();
  return null;
}

const instance = createApi();

/** The active backend. `null` only when Supabase is missing and local mode is disabled. */
export const apiOrNull = instance;

export const api: AtlasApi = instance ?? (new Proxy({}, {
  get() {
    throw new Error('Backend not configured');
  },
}) as AtlasApi);

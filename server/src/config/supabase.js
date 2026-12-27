import { createClient } from '@supabase/supabase-js';
import { env } from './env.js';

let adminClient = null;

export function getSupabaseAdmin() {
  if (!env.isSupabaseConfigured) {
    const err = new Error('Server chưa cấu hình SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.');
    err.statusCode = 503;
    throw err;
  }

  if (!adminClient) {
    adminClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }

  return adminClient;
}

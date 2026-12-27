import { getSupabaseAdmin } from '../config/supabase.js';
import { generateApiToken } from '../utils/hash.js';
import { AppError } from './errorHandler.js';

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function isJwtFormat(token) {
  return token.split('.').length === 3;
}

async function ensureUserProfile(supabase, authUser) {
  const { data: existing, error: fetchErr } = await supabase
    .from('users')
    .select('*')
    .eq('id', authUser.id)
    .maybeSingle();

  if (fetchErr) {
    throw new AppError('Không thể truy vấn thông tin người dùng.', 500);
  }

  if (existing) return existing;

  const email = authUser.email || '';
  const fullName =
    authUser.user_metadata?.full_name || (email ? email.split('@')[0] : 'Người dùng');

  const { data: created, error: insertErr } = await supabase
    .from('users')
    .upsert(
      {
        id: authUser.id,
        email,
        full_name: fullName,
        digest_email: email || null,
        api_token: generateApiToken(),
      },
      { onConflict: 'id' }
    )
    .select('*')
    .single();

  if (insertErr) {
    throw new AppError('Không thể khởi tạo hồ sơ người dùng.', 500);
  }

  return created;
}

/**
 * Middleware xác thực hỗ trợ cả:
 * 1. Personal `api_token` (dùng cho Chrome Extension)
 * 2. Supabase JWT Access Token (dùng cho Web App)
 */
export async function requireAuth(req, _res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError(
        'Thiếu thông tin xác thực (Authorization: Bearer <token>).',
        401
      );
    }

    const supabase = getSupabaseAdmin();

    if (isJwtFormat(token)) {
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data?.user) {
        throw new AppError('Phiên đăng nhập hết hạn hoặc JWT không hợp lệ.', 401);
      }

      req.user = await ensureUserProfile(supabase, data.user);
      req.authMethod = 'jwt';
      return next();
    }

    const { data: user, error: tokenErr } = await supabase
      .from('users')
      .select('*')
      .eq('api_token', token)
      .maybeSingle();

    if (tokenErr) {
      throw new AppError('Không thể xác thực API Token.', 500);
    }

    if (!user) {
      throw new AppError('API Token không hợp lệ hoặc đã bị thu hồi.', 401);
    }

    req.user = user;
    req.authMethod = 'api_token';
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Chỉ cho phép xác thực bằng Supabase JWT (dành cho thao tác nhạy cảm trên Web App).
 */
export function requireJwt(req, _res, next) {
  if (req.authMethod !== 'jwt') {
    return next(
      new AppError('Thao tác này yêu cầu đăng nhập từ Web App (JWT).', 403)
    );
  }
  return next();
}

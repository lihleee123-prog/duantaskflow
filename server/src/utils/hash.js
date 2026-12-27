import crypto from 'node:crypto';

/**
 * Sinh external_id chống trùng lặp tuyệt đối theo SHA-256(title + due_at).
 * Nếu nguồn đã gửi external_id hợp lệ, chuẩn hóa và giữ nguyên.
 */
export function resolveExternalId({ external_id, title, due_at }) {
  if (typeof external_id === 'string' && external_id.trim().length > 0) {
    return external_id.trim().slice(0, 255);
  }

  const normalizedTitle = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const normalizedDueAt = new Date(due_at).toISOString();
  const payload = `${normalizedTitle}|${normalizedDueAt}`;

  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function generateApiToken() {
  return `tf_${crypto.randomBytes(24).toString('hex')}`;
}

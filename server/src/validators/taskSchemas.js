import { z } from 'zod';
import { parseDueAtToIso, parseFilterBoundary } from '../utils/timezone.js';

const httpUrlSchema = z
  .string()
  .trim()
  .max(2048, 'URL nguồn quá dài.')
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'source_url phải bắt đầu bằng http:// hoặc https://' }
  )
  .transform((val) => val || null);

const dueAtSchema = z
  .union([z.string(), z.date()])
  .transform((val) => parseDueAtToIso(val))
  .refine((val) => val !== null, {
    message:
      'due_at không hợp lệ. Hỗ trợ ISO 8601, YYYY-MM-DD HH:mm hoặc DD/MM/YYYY HH:mm (UTC+7).',
  });

export const priorityEnum = z.enum(['low', 'medium', 'high', 'urgent']);
export const statusEnum = z.enum(['pending', 'in_progress', 'done']);
export const kindEnum = z.enum(['task', 'event']);
const assigneeSchema = z.string().trim().max(120, 'Tên người được giao tối đa 120 ký tự.');

export const syncTaskSchema = z.object({
  external_id: z
    .string()
    .trim()
    .max(255, 'external_id tối đa 255 ký tự.')
    .optional()
    .nullable()
    .transform((v) => v || undefined),
  title: z
    .string({ required_error: 'Tiêu đề công việc là bắt buộc.' })
    .trim()
    .min(1, 'Tiêu đề công việc không được để trống.')
    .max(300, 'Tiêu đề công việc tối đa 300 ký tự.'),
  description: z
    .string()
    .trim()
    .max(5000, 'Mô tả tối đa 5000 ký tự.')
    .optional()
    .nullable()
    .transform((v) => v ?? ''),
  source_url: httpUrlSchema.optional().nullable().transform((v) => v ?? null),
  due_at: dueAtSchema,
  priority: priorityEnum.optional().default('medium'),
  status: statusEnum.optional().default('pending'),
  kind: kindEnum.optional().nullable(),
  assignee: assigneeSchema.optional(),
  // Extension báo "mục này vừa đổi giờ, trước đó là…" để cập nhật mục cũ thay vì tạo mục mới
  previous_due_at: dueAtSchema.optional(),
});

export const updateTaskSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Tiêu đề không được để trống.')
      .max(300, 'Tiêu đề tối đa 300 ký tự.')
      .optional(),
    description: z
      .string()
      .trim()
      .max(5000, 'Mô tả tối đa 5000 ký tự.')
      .optional()
      .nullable()
      .transform((v) => (v === null ? '' : v)),
    source_url: httpUrlSchema.optional().nullable(),
    due_at: dueAtSchema.optional(),
    priority: priorityEnum.optional(),
    status: statusEnum.optional(),
    kind: kindEnum.optional().nullable(),
    assignee: assigneeSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Cần cung cấp ít nhất một trường để cập nhật.',
  });

export const listTasksQuerySchema = z
  .object({
    from: z.string().optional(),
    to: z.string().optional(),
    status: z.enum(['all', 'pending', 'in_progress', 'done']).optional(),
    priority: z.enum(['all', 'low', 'medium', 'high', 'urgent']).optional(),
    search: z.string().trim().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional().default(200),
    offset: z.coerce.number().int().min(0).optional().default(0),
  })
  .transform((q) => ({
    ...q,
    fromIso: q.from ? parseFilterBoundary(q.from, false) : null,
    toIso: q.to ? parseFilterBoundary(q.to, true) : null,
  }))
  .refine((q) => !q.from || q.fromIso !== null, {
    message: 'Tham số from không hợp lệ.',
    path: ['from'],
  })
  .refine((q) => !q.to || q.toIso !== null, {
    message: 'Tham số to không hợp lệ.',
    path: ['to'],
  });

export const uuidParamSchema = z.object({
  id: z.string().uuid('ID công việc không đúng định dạng UUID.'),
});

const slotPrefsSchema = z.object({
  on: z.boolean(),
  at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ nhắc phải có dạng HH:mm.'),
});

const pushPrefsSchema = z.object({
  morning: slotPrefsSchema,
  noon: slotPrefsSchema,
  evening: slotPrefsSchema,
  before30: z.boolean(),
  urgent: z.boolean(),
});

export const updateProfileSchema = z
  .object({
    full_name: z.string().trim().max(120, 'Tên tối đa 120 ký tự.').optional(),
    digest_email: z
      .string()
      .trim()
      .email('Email nhận báo cáo không hợp lệ.')
      .optional()
      .or(z.literal(''))
      .nullable()
      .transform((v) => (v ? v : null)),
    digest_enabled: z.boolean().optional(),
    push_prefs: pushPrefsSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Cần cung cấp ít nhất một trường để cập nhật.',
  });

export const importCommitSchema = z.object({
  items: z
    .array(syncTaskSchema)
    .min(1, 'Cần chọn ít nhất 1 công việc để nhập.')
    .max(200, 'Chỉ nhập tối đa 200 công việc mỗi lần.'),
});

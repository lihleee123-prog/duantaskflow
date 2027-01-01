import { Router } from 'express';
import multer from 'multer';
import { getSupabaseAdmin } from '../config/supabase.js';
import { pushUrgentTask } from '../jobs/pushReminder.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  buildExcelTemplateBuffer,
  parseUploadedTaskFile,
} from '../services/fileImport.js';
import {
  buildGoogleCalendarWebLink,
  deleteGoogleEvent,
  upsertGoogleEvent,
} from '../services/googleCalendar.js';
import { resolveExternalId } from '../utils/hash.js';
import { buildTaskIcs } from '../utils/ics.js';
import {
  importCommitSchema,
  listTasksQuerySchema,
  syncTaskSchema,
  updateTaskSchema,
  uuidParamSchema,
} from '../validators/taskSchemas.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

router.use(requireAuth);

/** Cột mới chỉ gửi xuống DB khi có giá trị, để vẫn lưu được nếu chưa chạy migration. */
function optionalColumns({ kind, assignee }) {
  return { ...(kind ? { kind } : {}), ...(assignee ? { assignee } : {}) };
}

/**
 * Extension báo mục này vừa đổi giờ: dời mục cũ sang giờ mới.
 * Trả về null nếu không tìm thấy mục cũ (khi đó lưu như mục mới).
 */
async function moveRescheduledTask(supabase, user, parsed, externalId) {
  const previousId = resolveExternalId({ ...parsed, due_at: parsed.previous_due_at });
  const { data: old } = await supabase
    .from('tasks')
    .select('*')
    .eq('user_id', user.id)
    .eq('external_id', previousId)
    // Người dùng đã tự sửa giờ thì giữ nguyên ý của họ
    .eq('due_at', parsed.previous_due_at)
    .maybeSingle();
  if (!old || old.status === 'done') return null;

  const { data: moved, error } = await supabase
    .from('tasks')
    .update({
      external_id: externalId,
      due_at: parsed.due_at,
      description: parsed.description || old.description,
    })
    .eq('id', old.id)
    .eq('user_id', user.id)
    .select('*')
    .single();
  if (error) return null;

  if (moved.google_event_id) await upsertGoogleEvent(user, moved);
  return moved;
}

function serializeTask(task) {
  return {
    ...task,
    google_calendar_url: buildGoogleCalendarWebLink(task),
  };
}

/**
 * POST /api/tasks/sync
 * - Tự sinh external_id = SHA-256(title + due_at) nếu client không gửi lên.
 * - Chống trùng lặp tuyệt đối theo (user_id, external_id):
 *   + Task mới -> 201 Created { duplicate: false, task }
 *   + Đã tồn tại -> 200 OK { duplicate: true, task }
 */
router.post('/sync', async (req, res, next) => {
  try {
    const parsed = syncTaskSchema.parse(req.body);
    const externalId = resolveExternalId(parsed);
    const supabase = getSupabaseAdmin();

    if (parsed.previous_due_at && parsed.previous_due_at !== parsed.due_at) {
      const moved = await moveRescheduledTask(supabase, req.user, parsed, externalId);
      if (moved) {
        return res.status(200).json({
          duplicate: false,
          rescheduled: true,
          message: 'Đã cập nhật giờ mới cho công việc.',
          task: serializeTask(moved),
        });
      }
    }

    // Kiểm tra trùng lặp trước để tránh thao tác Google Calendar dư thừa
    const { data: existing, error: existingErr } = await supabase
      .from('tasks')
      .select('*')
      .eq('user_id', req.user.id)
      .eq('external_id', externalId)
      .maybeSingle();

    if (existingErr) {
      throw new AppError('Lỗi kiểm tra công việc trùng lặp.', 500);
    }

    if (existing) {
      return res.status(200).json({
        duplicate: true,
        message: 'Công việc này đã tồn tại trong lịch trình của bạn.',
        task: serializeTask(existing),
      });
    }

    const { data: inserted, error: insertErr } = await supabase
      .from('tasks')
      .insert({
        user_id: req.user.id,
        external_id: externalId,
        title: parsed.title,
        description: parsed.description,
        source_url: parsed.source_url,
        due_at: parsed.due_at,
        priority: parsed.priority,
        status: parsed.status,
        ...optionalColumns(parsed),
      })
      .select('*')
      .single();

    // Xử lý race condition nếu 2 request cùng insert 1 external_id cùng lúc (Postgres unique violation 23505)
    if (insertErr) {
      if (insertErr.code === '23505') {
        const { data: raced } = await supabase
          .from('tasks')
          .select('*')
          .eq('user_id', req.user.id)
          .eq('external_id', externalId)
          .maybeSingle();

        return res.status(200).json({
          duplicate: true,
          message: 'Công việc này đã tồn tại trong lịch trình của bạn.',
          task: raced ? serializeTask(raced) : null,
        });
      }
      console.error('[Tasks] Insert failed:', insertErr.code, insertErr.message);
      if (insertErr.code === '23514') {
        throw new AppError(
          'Database chưa cập nhật ràng buộc giá trị hợp lệ (hãy chạy ALTER TABLE tasks_priority_check để thêm "urgent").',
          400
        );
      }
      throw new AppError('Không thể lưu công việc mới.', 500);
    }

    // Extension tự gửi về (không phải người dùng gõ tay) và là mục hỏa tốc → báo ngay
    if (req.authMethod === 'api_token' && inserted.priority === 'urgent') {
      pushUrgentTask(req.user, inserted);
    }

    let finalTask = inserted;
    const gcal = await upsertGoogleEvent(req.user, inserted);
    if (gcal.synced && gcal.eventId) {
      const { data: updated } = await supabase
        .from('tasks')
        .update({ google_event_id: gcal.eventId })
        .eq('id', inserted.id)
        .eq('user_id', req.user.id)
        .select('*')
        .single();
      if (updated) finalTask = updated;
    }

    return res.status(201).json({
      duplicate: false,
      googleSynced: gcal.synced,
      message: 'Đã thêm công việc mới vào lịch trình.',
      task: serializeTask(finalTask),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /api/tasks/import/template
 * Tải file Excel mẫu (.xlsx) để người dùng điền công việc hàng loạt.
 */
router.get('/import/template', (_req, res) => {
  const buffer = buildExcelTemplateBuffer();
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="mau-lich-trinh-taskflow.xlsx"'
  );
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).send(buffer);
});

/**
 * POST /api/tasks/import/preview
 * Đọc file Excel (.xlsx, .xls, .csv) hoặc Word (.docx) và trả về danh sách preview chưa lưu DB.
 */
router.post('/import/preview', upload.single('file'), async (req, res, next) => {
  try {
    const result = await parseUploadedTaskFile(req.file);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/tasks/import/commit
 * Lưu hàng loạt danh sách công việc đã xác nhận, tự chống trùng theo SHA-256 (user_id, external_id).
 */
router.post('/import/commit', async (req, res, next) => {
  try {
    const { items } = importCommitSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    // Khử trùng ngay trong cùng payload upload
    const uniqueByExternalId = new Map();
    const internalDuplicateTitles = [];

    for (const item of items) {
      const externalId = resolveExternalId(item);
      if (uniqueByExternalId.has(externalId)) {
        internalDuplicateTitles.push(item.title);
      } else {
        uniqueByExternalId.set(externalId, { ...item, external_id: externalId });
      }
    }

    const candidates = Array.from(uniqueByExternalId.values());
    const externalIds = candidates.map((c) => c.external_id);

    const { data: existingRows, error: findErr } = await supabase
      .from('tasks')
      .select('external_id, title')
      .eq('user_id', req.user.id)
      .in('external_id', externalIds);

    if (findErr) {
      throw new AppError('Lỗi kiểm tra công việc trùng lặp.', 500);
    }

    const existingSet = new Set((existingRows || []).map((r) => r.external_id));
    const toInsert = [];
    const duplicateTitles = [...internalDuplicateTitles];

    for (const item of candidates) {
      if (existingSet.has(item.external_id)) {
        duplicateTitles.push(item.title);
      } else {
        toInsert.push({
          user_id: req.user.id,
          external_id: item.external_id,
          title: item.title,
          description: item.description,
          source_url: item.source_url,
          due_at: item.due_at,
          priority: item.priority,
          status: item.status,
        });
      }
    }

    let created = [];
    const errors = [];

    if (toInsert.length > 0) {
      const { data: insertedRows, error: insertErr } = await supabase
        .from('tasks')
        .insert(toInsert)
        .select('*');

      if (insertErr) {
        // Fallback insert từng dòng nếu có xung đột race condition hoặc lỗi đơn lẻ
        for (const row of toInsert) {
          const { data: single, error: singleErr } = await supabase
            .from('tasks')
            .insert(row)
            .select('*')
            .single();

          if (singleErr) {
            if (singleErr.code === '23505') {
              duplicateTitles.push(row.title);
            } else {
              errors.push({ title: row.title, message: singleErr.message });
            }
          } else if (single) {
            created.push(single);
          }
        }
      } else {
        created = insertedRows || [];
      }
    }

    // Đồng bộ Google Calendar nếu user đã kết nối OAuth (không chặn response nếu lỗi)
    if (req.user.google_calendar_tokens && created.length > 0) {
      const syncedTasks = [];
      for (const task of created) {
        const gcal = await upsertGoogleEvent(req.user, task);
        if (gcal.synced && gcal.eventId) {
          const { data: updated } = await supabase
            .from('tasks')
            .update({ google_event_id: gcal.eventId })
            .eq('id', task.id)
            .eq('user_id', req.user.id)
            .select('*')
            .single();
          syncedTasks.push(updated || task);
        } else {
          syncedTasks.push(task);
        }
      }
      created = syncedTasks;
    }

    return res.status(created.length > 0 ? 201 : 200).json({
      message: `Đã thêm ${created.length} công việc, bỏ qua ${duplicateTitles.length} trùng lặp.`,
      createdCount: created.length,
      duplicateCount: duplicateTitles.length,
      errorCount: errors.length,
      created: created.map(serializeTask),
      duplicates: duplicateTitles,
      errors,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /api/tasks?from=&to=&status=&priority=&search=&limit=&offset=
 */
router.get('/', async (req, res, next) => {
  try {
    const query = listTasksQuerySchema.parse(req.query);
    const supabase = getSupabaseAdmin();

    let builder = supabase
      .from('tasks')
      .select('*', { count: 'exact' })
      .eq('user_id', req.user.id)
      .order('due_at', { ascending: true })
      .range(query.offset, query.offset + query.limit - 1);

    if (query.fromIso) builder = builder.gte('due_at', query.fromIso);
    if (query.toIso) builder = builder.lte('due_at', query.toIso);
    if (query.status && query.status !== 'all') builder = builder.eq('status', query.status);
    if (query.priority && query.priority !== 'all') {
      builder = builder.eq('priority', query.priority);
    }
    if (query.search) {
      // Escape các ký tự đặc biệt của PostgREST ilike pattern
      const safeSearch = query.search.replace(/[%_\\,()]/g, '\\$&');
      builder = builder.or(`title.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`);
    }

    const { data, error, count } = await builder;
    if (error) {
      throw new AppError('Không thể tải danh sách công việc.', 500);
    }

    return res.json({
      tasks: (data || []).map(serializeTask),
      count: count ?? (data ? data.length : 0),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /api/tasks/:id/ics
 * Xuất file .ics chuẩn iCalendar (thêm 1 chạm vào iPhone/Android/Outlook).
 */
router.get('/:id/ics', async (req, res, next) => {
  try {
    const { id } = uuidParamSchema.parse(req.params);
    const supabase = getSupabaseAdmin();

    const { data: task, error } = await supabase
      .from('tasks')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.user.id)
      .maybeSingle();

    if (error) {
      throw new AppError('Không thể truy vấn công việc.', 500);
    }
    if (!task) {
      throw new AppError('Không tìm thấy công việc.', 404);
    }

    const { filename, content } = buildTaskIcs(task);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(content);
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /api/tasks/:id
 */
router.get('/:id', async (req, res, next) => {
  try {
    const { id } = uuidParamSchema.parse(req.params);
    const supabase = getSupabaseAdmin();

    const { data: task, error } = await supabase
      .from('tasks')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.user.id)
      .maybeSingle();

    if (error) throw new AppError('Không thể truy vấn công việc.', 500);
    if (!task) throw new AppError('Không tìm thấy công việc.', 404);

    return res.json({ task: serializeTask(task) });
  } catch (err) {
    return next(err);
  }
});

/**
 * PATCH /api/tasks/:id
 */
router.patch('/:id', async (req, res, next) => {
  try {
    const { id } = uuidParamSchema.parse(req.params);
    const updates = updateTaskSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: existing, error: findErr } = await supabase
      .from('tasks')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.user.id)
      .maybeSingle();

    if (findErr) throw new AppError('Không thể truy vấn công việc.', 500);
    if (!existing) throw new AppError('Không tìm thấy công việc.', 404);

    const { data: updated, error: updateErr } = await supabase
      .from('tasks')
      .update(updates)
      .eq('id', id)
      .eq('user_id', req.user.id)
      .select('*')
      .single();

    if (updateErr) {
      console.error('[Tasks] Update failed:', updateErr.code, updateErr.message);
      if (updateErr.code === 'PGRST204' || updateErr.code === '42703') {
        throw new AppError('Database chưa có cột mới. Hãy chạy file migration_reminders.sql.', 400);
      }
      if (updateErr.code === '23514') {
        throw new AppError(
          'Database chưa cập nhật ràng buộc giá trị hợp lệ (hãy chạy ALTER TABLE tasks_priority_check để thêm "urgent").',
          400
        );
      }
      throw new AppError('Không thể cập nhật công việc.', 500);
    }

    let finalTask = updated;
    if (updated.google_event_id || req.user.google_calendar_tokens) {
      const gcal = await upsertGoogleEvent(req.user, updated);
      if (gcal.synced && gcal.eventId && gcal.eventId !== updated.google_event_id) {
        const { data: reUpdated } = await supabase
          .from('tasks')
          .update({ google_event_id: gcal.eventId })
          .eq('id', id)
          .eq('user_id', req.user.id)
          .select('*')
          .single();
        if (reUpdated) finalTask = reUpdated;
      }
    }

    return res.json({
      message: 'Đã cập nhật công việc.',
      task: serializeTask(finalTask),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * DELETE /api/tasks/:id
 * Nếu có google_event_id thì xóa luôn trên Google Calendar (an toàn, không lỗi nếu Google API gián đoạn).
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const { id } = uuidParamSchema.parse(req.params);
    const supabase = getSupabaseAdmin();

    const { data: existing, error: findErr } = await supabase
      .from('tasks')
      .select('id, title, google_event_id')
      .eq('id', id)
      .eq('user_id', req.user.id)
      .maybeSingle();

    if (findErr) throw new AppError('Không thể truy vấn công việc.', 500);
    if (!existing) throw new AppError('Không tìm thấy công việc.', 404);

    let googleDeleteResult = { deleted: false, reason: 'no_event_id' };
    if (existing.google_event_id) {
      googleDeleteResult = await deleteGoogleEvent(req.user, existing.google_event_id);
    }

    const { error: deleteErr } = await supabase
      .from('tasks')
      .delete()
      .eq('id', id)
      .eq('user_id', req.user.id);

    if (deleteErr) throw new AppError('Không thể xóa công việc.', 500);

    return res.json({
      message: 'Đã xóa công việc.',
      deletedId: id,
      googleEventDeleted: googleDeleteResult.deleted,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;

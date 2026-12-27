import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(message, statusCode = 500, details = undefined) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: `Không tìm thấy đường dẫn ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Dữ liệu đầu vào không hợp lệ.',
      details: err.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message,
      })),
    });
  }

  if (err?.name === 'MulterError') {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Kích thước file vượt quá giới hạn 5MB.'
        : `Lỗi tải file lên: ${err.message}`;
    return res.status(400).json({ error: message });
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: 'Payload JSON không hợp lệ.',
    });
  }

  const statusCode = err?.statusCode || err?.status || 500;
  if (statusCode >= 500) {
    console.error(`[ERROR] ${req.method} ${req.originalUrl}:`, err);
  }

  return res.status(statusCode).json({
    error:
      statusCode >= 500 && process.env.NODE_ENV === 'production'
        ? 'Lỗi hệ thống. Vui lòng thử lại sau.'
        : err?.message || 'Đã xảy ra lỗi không xác định.',
    ...(err?.details ? { details: err.details } : {}),
  });
}

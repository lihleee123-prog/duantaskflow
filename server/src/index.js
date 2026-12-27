import { createApp } from './app.js';
import { env, validateStartupConfig } from './config/env.js';
import { startDailyDigestCron, stopDailyDigestCron } from './jobs/dailyDigest.js';
import { startPushReminderCron, stopPushReminderCron } from './jobs/pushReminder.js';
import { initWebPush } from './services/webpush.js';

validateStartupConfig();

const app = createApp();
const server = app.listen(env.PORT, () => {
  console.info(
    `[TaskFlow Server] Đang chạy tại http://localhost:${env.PORT} (Timezone: ${env.TIMEZONE})`
  );
  initWebPush();
  startDailyDigestCron();
  startPushReminderCron();
});

function shutdown(signal) {
  console.info(`[TaskFlow Server] Nhận tín hiệu ${signal}, đang dừng server...`);
  stopDailyDigestCron();
  stopPushReminderCron();
  server.close(() => {
    console.info('[TaskFlow Server] Đã đóng kết nối an toàn.');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

import { Router } from 'express';
import { env } from '../config/env.js';
import { getHcmDayBounds, HCM_TIMEZONE } from '../utils/timezone.js';

const router = Router();

router.get('/', (_req, res) => {
  const today = getHcmDayBounds();
  res.json({
    status: 'ok',
    service: 'taskflow-server',
    timezone: HCM_TIMEZONE,
    today: today.dateKey,
    integrations: {
      supabase: env.isSupabaseConfigured,
      googleOAuth: env.isGoogleConfigured,
      emailProvider: env.activeEmailProvider || 'none',
    },
  });
});

export default router;

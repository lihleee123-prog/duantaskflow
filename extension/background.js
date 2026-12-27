/**
 * TaskFlow Collector - Manifest V3 Service Worker
 * Thực hiện toàn bộ request API ở background để tránh lỗi CORS/Mixed Content trên trang nguồn
 * và giữ API Token tách biệt khỏi DOM của bên thứ ba.
 */

const DEFAULT_CONFIG = {
  backendUrl: 'http://localhost:4000',
  apiToken: '',
};

const REQUEST_TIMEOUT_MS = 12000;

function normalizeBaseUrl(url) {
  return String(url || '')
    .trim()
    .replace(/\/+$/, '');
}

async function getConfig() {
  const stored = await chrome.storage.sync.get(DEFAULT_CONFIG);
  return {
    backendUrl: normalizeBaseUrl(stored.backendUrl || DEFAULT_CONFIG.backendUrl),
    apiToken: String(stored.apiToken || '').trim(),
  };
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function parseErrorMessage(response) {
  try {
    const data = await response.json();
    if (data?.details?.length) {
      return `${data.error || 'Lỗi dữ liệu'} (${data.details.map((d) => d.message).join('; ')})`;
    }
    return data?.error || data?.message || `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status} ${response.statusText || ''}`.trim();
  }
}

async function handleTestConnection(overrideConfig) {
  const stored = await getConfig();
  const backendUrl = normalizeBaseUrl(overrideConfig?.backendUrl ?? stored.backendUrl);
  const apiToken = String(overrideConfig?.apiToken ?? stored.apiToken).trim();

  if (!backendUrl || !/^https?:\/\//i.test(backendUrl)) {
    return {
      ok: false,
      error: 'Backend URL không hợp lệ (cần bắt đầu bằng http:// hoặc https://).',
    };
  }

  if (!apiToken) {
    return {
      ok: false,
      error: 'Vui lòng nhập API Token cá nhân lấy từ trang Cài đặt TaskFlow.',
    };
  }

  try {
    const res = await fetchWithTimeout(`${backendUrl}/api/profile`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiToken}`,
      },
    });

    if (!res.ok) {
      const msg = await parseErrorMessage(res);
      return { ok: false, status: res.status, error: msg };
    }

    const data = await res.json();
    return {
      ok: true,
      status: res.status,
      profile: data.profile,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, error: 'Kết nối quá thời gian chờ (timeout).' };
    }
    return {
      ok: false,
      error: `Không kết nối được tới ${backendUrl}. Kiểm tra server đã chạy và host_permissions trong manifest.json.`,
    };
  }
}

async function handleSyncAllTasks(items) {
  const { backendUrl, apiToken } = await getConfig();

  if (!backendUrl || !/^https?:\/\//i.test(backendUrl)) {
    return { ok: false, error: 'Chưa cấu hình Backend URL hợp lệ trong popup extension.' };
  }

  if (!apiToken) {
    return { ok: false, error: 'Chưa nhập API Token. Mở biểu tượng TaskFlow trên thanh công cụ để cài đặt.' };
  }

  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'Không có công việc nào để lưu.' };
  }

  try {
    const res = await fetchWithTimeout(`${backendUrl}/api/tasks/import/commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify({ items }),
    });

    if (!res.ok) {
      const msg = await parseErrorMessage(res);
      return { ok: false, status: res.status, error: msg };
    }

    const data = await res.json();
    return {
      ok: true,
      status: res.status,
      createdCount: data.createdCount ?? 0,
      duplicateCount: data.duplicateCount ?? 0,
      errorCount: data.errorCount ?? 0,
      message: data.message,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, error: 'Gửi dữ liệu quá thời gian chờ (timeout).' };
    }
    return {
      ok: false,
      error: `Không thể kết nối Backend (${backendUrl}). Kiểm tra mạng hoặc server.`,
    };
  }
}

async function handleSyncTask(payload) {
  const { backendUrl, apiToken } = await getConfig();

  if (!backendUrl || !/^https?:\/\//i.test(backendUrl)) {
    return { ok: false, error: 'Chưa cấu hình Backend URL hợp lệ trong popup extension.' };
  }

  if (!apiToken) {
    return { ok: false, error: 'Chưa nhập API Token. Mở biểu tượng TaskFlow trên thanh công cụ để cài đặt.' };
  }

  try {
    const res = await fetchWithTimeout(`${backendUrl}/api/tasks/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const msg = await parseErrorMessage(res);
      return { ok: false, status: res.status, error: msg };
    }

    const data = await res.json();
    return {
      ok: true,
      status: res.status,
      duplicate: Boolean(data.duplicate),
      message: data.message,
      task: data.task,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, error: 'Gửi dữ liệu quá thời gian chờ (timeout).' };
    }
    return {
      ok: false,
      error: `Không thể kết nối Backend (${backendUrl}). Kiểm tra mạng hoặc server.`,
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  if (message.type === 'TEST_CONNECTION') {
    handleTestConnection(message.payload).then(sendResponse);
    return true;
  }

  if (message.type === 'SYNC_ALL_TASKS') {
    handleSyncAllTasks(message.payload?.items).then(sendResponse);
    return true;
  }

  if (message.type === 'SYNC_TASK') {
    handleSyncTask(message.payload).then(sendResponse);
    return true;
  }

  return false;
});

export const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(
  /\/+$/,
  ''
);

async function request(path, { token, method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.details?.length) {
        message = `${data.error || 'Lỗi dữ liệu'}: ${data.details.map((d) => d.message).join('; ')}`;
      } else {
        message = data?.error || data?.message || message;
      }
    } catch {
      // ignore JSON parse error
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }

  return res.json();
}

export const api = {
  getProfile: (token) => request('/api/profile', { token }),
  updateProfile: (token, payload) =>
    request('/api/profile', { token, method: 'PATCH', body: payload }),
  regenerateToken: (token) =>
    request('/api/profile/regenerate-token', { token, method: 'POST' }),
  sendTestDigest: (token) =>
    request('/api/profile/test-digest', { token, method: 'POST' }),

  listTasks: (token, params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') {
        qs.set(k, String(v));
      }
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/tasks${suffix}`, { token });
  },
  syncTask: (token, payload) =>
    request('/api/tasks/sync', { token, method: 'POST', body: payload }),
  updateTask: (token, id, payload) =>
    request(`/api/tasks/${encodeURIComponent(id)}`, {
      token,
      method: 'PATCH',
      body: payload,
    }),
  deleteTask: (token, id) =>
    request(`/api/tasks/${encodeURIComponent(id)}`, { token, method: 'DELETE' }),

  async downloadTaskIcs(token, id) {
    const res = await fetch(`${API_BASE_URL}/api/tasks/${encodeURIComponent(id)}/ics`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Không thể xuất file .ics (HTTP ${res.status}).`);
    }
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match ? match[1] : `taskflow-${id}.ics`;

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async downloadImportTemplate(token) {
    const res = await fetch(`${API_BASE_URL}/api/tasks/import/template`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Không thể tải file mẫu (HTTP ${res.status}).`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mau-lich-trinh-taskflow.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async previewImportFile(token, file) {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`${API_BASE_URL}/api/tasks/import/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Không thể đọc file (HTTP ${res.status}).`);
    }
    return data;
  },

  commitImportItems: (token, items) =>
    request('/api/tasks/import/commit', {
      token,
      method: 'POST',
      body: { items },
    }),

  getGoogleAuthUrl: (token) => request('/api/integrations/google/url', { token }),
  disconnectGoogle: (token) =>
    request('/api/integrations/google/disconnect', { token, method: 'POST' }),
};

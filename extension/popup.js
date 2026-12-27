const DEFAULT_BACKEND_URL = 'http://localhost:4000';

const form = document.getElementById('configForm');
const backendUrlInput = document.getElementById('backendUrl');
const apiTokenInput = document.getElementById('apiToken');
const toggleTokenBtn = document.getElementById('toggleTokenBtn');
const saveBtn = document.getElementById('saveBtn');
const testBtn = document.getElementById('testBtn');
const injectBtn = document.getElementById('injectBtn');
const statusBox = document.getElementById('statusBox');

function showStatus(type, message) {
  statusBox.className = `status ${type}`;
  statusBox.textContent = message;
}

function normalizeUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

async function loadSavedConfig() {
  const data = await chrome.storage.sync.get({
    backendUrl: DEFAULT_BACKEND_URL,
    apiToken: '',
  });
  backendUrlInput.value = data.backendUrl || DEFAULT_BACKEND_URL;
  apiTokenInput.value = data.apiToken || '';
}

toggleTokenBtn.addEventListener('click', () => {
  const isPassword = apiTokenInput.type === 'password';
  apiTokenInput.type = isPassword ? 'text' : 'password';
  toggleTokenBtn.textContent = isPassword ? 'Ẩn' : 'Hiện';
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const backendUrl = normalizeUrl(backendUrlInput.value);
  const apiToken = apiTokenInput.value.trim();

  if (!/^https?:\/\//i.test(backendUrl)) {
    showStatus('error', 'Backend URL phải bắt đầu bằng http:// hoặc https://');
    return;
  }

  if (!apiToken) {
    showStatus('error', 'Vui lòng nhập API Token cá nhân.');
    return;
  }

  saveBtn.disabled = true;
  try {
    await chrome.storage.sync.set({ backendUrl, apiToken });
    backendUrlInput.value = backendUrl;
    showStatus('success', 'Đã lưu cấu hình vào Chrome Sync.');
  } catch (err) {
    showStatus('error', `Không thể lưu cấu hình: ${err.message}`);
  } finally {
    saveBtn.disabled = false;
  }
});

testBtn.addEventListener('click', async () => {
  const backendUrl = normalizeUrl(backendUrlInput.value);
  const apiToken = apiTokenInput.value.trim();

  testBtn.disabled = true;
  showStatus('info', 'Đang kiểm tra kết nối tới server...');

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'TEST_CONNECTION',
      payload: { backendUrl, apiToken },
    });

    if (res?.ok) {
      const displayName = res.profile?.full_name || res.profile?.email || 'Tài khoản hợp lệ';
      showStatus('success', `Kết nối thành công! Xin chào ${displayName} (${res.profile?.email || ''}).`);
    } else {
      showStatus('error', `Lỗi kết nối: ${res?.error || 'Không rõ nguyên nhân.'}`);
    }
  } catch (err) {
    showStatus('error', `Không thể gửi yêu cầu kiểm tra: ${err.message}`);
  } finally {
    testBtn.disabled = false;
  }
});

injectBtn.addEventListener('click', async () => {
  injectBtn.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      showStatus('error', 'Không tìm thấy tab đang mở.');
      return;
    }

    if (tab.url && /^(chrome|edge|about|chrome-extension):/i.test(tab.url)) {
      showStatus('error', 'Chrome không cho phép chèn script vào trang hệ thống.');
      return;
    }

    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ['content.css'],
    });

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });

    showStatus('success', 'Đã bật nút "Lưu vào lịch trình" trên tab hiện tại!');
  } catch (err) {
    showStatus(
      'error',
      `Không thể gắn nút lên trang này: ${err.message}. (Nếu là file://, hãy bật "Allow access to file URLs" trong chrome://extensions)`
    );
  } finally {
    injectBtn.disabled = false;
  }
});

loadSavedConfig();

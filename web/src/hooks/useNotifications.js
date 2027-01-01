/**
 * useNotifications
 * Quản lý toàn bộ vòng đời Web Push: permission, subscribe, unsubscribe.
 * Tự động subscribe lại nếu user đã từng cho phép nhưng subscription hết hạn.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../lib/api.js';

const LS_KEY = 'taskflow-push-endpoint';

/** Chuyển base64url string → Uint8Array cho applicationServerKey */
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

/**
 * @param {string|null} token  — JWT token của user (null = chưa đăng nhập)
 */
export function useNotifications(token) {
  const [permission, setPermission] = useState(() =>
    'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [supported, setSupported] = useState(false);
  const vapidKeyRef = useRef(null);

  // Kiểm tra hỗ trợ SW + Push
  useEffect(() => {
    const ok =
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window;
    setSupported(ok);
  }, []);

  // Lấy VAPID public key từ server (1 lần)
  const getVapidKey = useCallback(async () => {
    if (vapidKeyRef.current) return vapidKeyRef.current;
    try {
      const res = await fetch(`${API_BASE_URL}/api/notifications/vapid-key`);
      if (!res.ok) return null;
      const { publicKey } = await res.json();
      vapidKeyRef.current = publicKey;
      return publicKey;
    } catch {
      return null;
    }
  }, []);

  // Kiểm tra xem subscription hiện tại có còn không
  const checkCurrentSubscription = useCallback(async () => {
    if (!supported) return null;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      return sub;
    } catch {
      return null;
    }
  }, [supported]);

  // Khởi tạo: đồng bộ trạng thái subscribed
  useEffect(() => {
    if (!supported || !token) return;

    checkCurrentSubscription().then((sub) => {
      setSubscribed(!!sub);
      // Nếu browser đã có sub nhưng server chưa biết → gửi lại
      if (sub && permission === 'granted') {
        const savedEndpoint = localStorage.getItem(LS_KEY);
        if (savedEndpoint !== sub.endpoint) {
          sendSubscriptionToServer(sub, token).catch(() => {});
        }
      }
    });
    setPermission(Notification.permission);
  }, [supported, token, checkCurrentSubscription, permission]);

  // Lắng nghe notification click từ SW → điều hướng
  useEffect(() => {
    if (!supported) return;
    const handler = (event) => {
      if (event.data?.type === 'NOTIFICATION_CLICK' && event.data.url) {
        window.location.href = event.data.url;
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, [supported]);

  async function sendSubscriptionToServer(subscription, authToken) {
    if (!authToken) return;
    const json = subscription.toJSON();
    const res = await fetch(`${API_BASE_URL}/api/notifications/subscribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: json.keys,
        userAgent: navigator.userAgent.slice(0, 200),
      }),
    });
    if (!res.ok) throw new Error(`Server chưa lưu được đăng ký (HTTP ${res.status})`);
    localStorage.setItem(LS_KEY, json.endpoint);
  }

  async function removeSubscriptionFromServer(endpoint, authToken) {
    if (!authToken || !endpoint) return;
    await fetch(`${API_BASE_URL}/api/notifications/subscribe`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ endpoint }),
    });
    localStorage.removeItem(LS_KEY);
  }

  /**
   * Yêu cầu permission và đăng ký push subscription.
   * Trả về { ok: boolean, reason?: string }
   */
  const subscribe = useCallback(async () => {
    if (!supported) return { ok: false, reason: 'unsupported' };
    if (!token) return { ok: false, reason: 'not_logged_in' };

    setLoading(true);
    try {
      // Yêu cầu permission nếu chưa có
      let perm = Notification.permission;
      if (perm === 'default') {
        perm = await Notification.requestPermission();
        setPermission(perm);
      }
      if (perm !== 'granted') {
        return { ok: false, reason: 'permission_denied' };
      }

      const vapidKey = await getVapidKey();
      if (!vapidKey) return { ok: false, reason: 'no_vapid_key' };

      const reg = await navigator.serviceWorker.ready;

      // Hủy sub cũ nếu có để tránh duplicate
      const existing = await reg.pushManager.getSubscription();
      if (existing) await existing.unsubscribe();

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      });

      await sendSubscriptionToServer(sub, token);
      setSubscribed(true);
      return { ok: true };
    } catch (err) {
      console.error('[useNotifications] subscribe error:', err);
      return { ok: false, reason: err.message };
    } finally {
      setLoading(false);
    }
  }, [supported, token, getVapidKey]);

  /**
   * Hủy đăng ký push subscription.
   */
  const unsubscribe = useCallback(async () => {
    if (!supported) return { ok: false };
    setLoading(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await removeSubscriptionFromServer(sub.endpoint, token);
        await sub.unsubscribe();
      } else {
        const savedEndpoint = localStorage.getItem(LS_KEY);
        if (savedEndpoint) await removeSubscriptionFromServer(savedEndpoint, token);
      }
      setSubscribed(false);
      return { ok: true };
    } catch (err) {
      console.error('[useNotifications] unsubscribe error:', err);
      return { ok: false, reason: err.message };
    } finally {
      setLoading(false);
    }
  }, [supported, token]);

  /**
   * Gửi push test qua server. Có `slot` thì gửi đúng nội dung thật của khung giờ đó.
   */
  const sendTest = useCallback(async (slot) => {
    if (!token) return { ok: false, reason: 'not_logged_in' };
    try {
      const res = await fetch(`${API_BASE_URL}/api/notifications/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(slot ? { slot } : {}),
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, reason: data.error || `HTTP ${res.status}` };
      return { ok: true, message: data.message, sentCount: data.sentCount };
    } catch (err) {
      return { ok: false, reason: err.message };
    }
  }, [token]);

  return {
    supported,
    permission,
    subscribed,
    loading,
    subscribe,
    unsubscribe,
    sendTest,
  };
}

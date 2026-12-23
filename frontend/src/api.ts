import type {
  AdminBotKey,
  AdminBotKeyList,
  AdminComment,
  AdminList,
  AdminNotification,
  AdminNotificationList,
  AdminNotificationPayload,
  AdminPost,
  AdminStats,
  AdminUser,
  AuthResponse,
  CommentItem,
  CommentList,
  MeResponse,
  MediaItem,
  Meta,
  NotificationUnreadResponse,
  Post,
  PostList,
  PresignResponse,
  Profile,
  RegisterResponse,
  SuggestedUser,
  UploadConfig,
  UserPrivate,
} from './types';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type RequestOptions = RequestInit & { body?: BodyInit | null };
type RequestInternalOptions = { retryOn401?: boolean };

function detailToMessage(data: unknown, fallback: string): string {
  const detail = data && typeof data === 'object' ? (data as { detail?: unknown }).detail : null;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: string };
    return first?.msg?.replace('Value error, ', '') || fallback;
  }
  return fallback;
}

export function hasSessionHint(): boolean {
  return document.cookie.split('; ').includes('guatian_has_session=1');
}

let refreshInFlight: Promise<AuthResponse | null> | null = null;

/** 直接用底层 fetch 调 /auth/refresh，避免被 401 拦截器递归调用。 */
async function doRefresh(): Promise<AuthResponse | null> {
  const call = async () => {
    try {
      return await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      return null;
    }
  };
  let response = await call();
  // 同一浏览器并发刷新时，另一个请求刚用过旧 refresh token 会返回 409；
  // 稍等片刻让浏览器带上刚轮换的新 Cookie 再试一次。
  if (response && response.status === 409) {
    await new Promise((resolve) => window.setTimeout(resolve, 350));
    response = await call();
  }
  if (!response || !response.ok) return null;
  const data = (await response.json().catch(() => null)) as AuthResponse | null;
  return data && data.user ? data : null;
}

export function refreshSession(): Promise<AuthResponse | null> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
  internal: RequestInternalOptions = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      credentials: 'include',
      ...options,
      headers,
    });
  } catch {
    throw new ApiError('网络好像开小差了，请稍后再试', 0);
  }

  const canRetry =
    internal.retryOn401 !== false && response.status === 401 && !path.startsWith('/auth/');
  if (canRetry) {
    if (hasSessionHint()) {
      const refreshed = await refreshSession();
      if (refreshed) {
        return request<T>(path, options, { retryOn401: false });
      }
    }
    window.dispatchEvent(new CustomEvent('guatian:auth-expired'));
    throw new ApiError('登录状态已过期，请重新登录', 401);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(detailToMessage(data, '请求没有成功，请稍后再试'), response.status);
  }
  return data as T;
}

function postQuery(params: Record<string, string | number | boolean | undefined | null>) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '' && value !== false) {
      search.set(key, String(value));
    }
  });
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export interface CreatePostPayload {
  title: string;
  content: string;
  category: string;
  tags: string[];
  media?: Array<Pick<MediaItem, 'object_key' | 'media_type' | 'mime_type' | 'size_bytes' | 'original_name'>>;
}

export const api = {
  auth: {
    me: () => request<MeResponse>('/auth/me'),
    login: (account: string, password: string) =>
      request<AuthResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: account, password }),
      }),
    register: (username: string, email: string, phone: string, password: string) =>
      request<RegisterResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ username, email, phone, password }),
      }),
    verifyEmail: (email: string, code: string) =>
      request<AuthResponse>('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ email, code }),
      }),
    resendCode: (email: string, purpose: 'register' | 'reset') =>
      request<{ ok: boolean; message: string; cooldown_seconds: number }>('/auth/resend-code', {
        method: 'POST',
        body: JSON.stringify({ email, purpose }),
      }),
    forgotPassword: (email: string) =>
      request<{ ok: boolean; message: string; cooldown_seconds: number }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    resetPassword: (email: string, code: string, password: string) =>
      request<{ ok: boolean; message: string }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, code, password }),
      }),
    refresh: () => refreshSession(),
    logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }, { retryOn401: false }),
  },
  meta: {
    get: () => request<Meta>('/meta'),
  },
  uploads: {
    config: () => request<UploadConfig>('/uploads/config'),
    presign: (payload: {
      filename: string;
      content_type: string;
      size_bytes: number;
      media_type: 'image' | 'video';
      purpose?: 'post' | 'notification';
    }) =>
      request<PresignResponse>('/uploads/presign', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },
  posts: {
    list: (params: {
      sort?: string;
      category?: string;
      q?: string;
      author_id?: number;
      bookmarked?: boolean;
      page?: number;
      page_size?: number;
    }) => request<PostList>(`/posts${postQuery(params)}`),
    get: (id: number) => request<{ post: Post }>(`/posts/${id}`),
    create: (payload: CreatePostPayload) =>
      request<{ post: Post }>('/posts', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    update: (
      id: number,
      payload: Partial<{ title: string; content: string; category: string; tags: string[] }>,
    ) =>
      request<{ post: Post }>(`/posts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    remove: (id: number) => request<{ ok: boolean }>(`/posts/${id}`, { method: 'DELETE' }),
    like: (id: number) =>
      request<{ liked: boolean; like_count: number }>(`/posts/${id}/like`, { method: 'POST' }),
    unlike: (id: number) =>
      request<{ liked: boolean; like_count: number }>(`/posts/${id}/like`, { method: 'DELETE' }),
    bookmark: (id: number) =>
      request<{ bookmarked: boolean; bookmark_count: number }>(`/posts/${id}/bookmark`, {
        method: 'POST',
      }),
    unbookmark: (id: number) =>
      request<{ bookmarked: boolean; bookmark_count: number }>(`/posts/${id}/bookmark`, {
        method: 'DELETE',
      }),
  },
  comments: {
    list: (postId: number) => request<CommentList>(`/posts/${postId}/comments`),
    create: (postId: number, payload: { content: string; parent_id?: number | null }) =>
      request<{ comment: CommentItem; comment_count: number }>(`/posts/${postId}/comments`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    remove: (commentId: number) =>
      request<{ ok: boolean; comment_count: number }>(`/comments/${commentId}`, {
        method: 'DELETE',
      }),
  },
  notifications: {
    unread: () => request<NotificationUnreadResponse>('/notifications/unread'),
    markRead: (id: number) =>
      request<{ ok: boolean; notification_id: number; already_read: boolean }>(
        `/notifications/${id}/read`,
        { method: 'POST' },
      ),
  },
  users: {
    profile: (id: number) => request<Profile>(`/users/${id}`),
    updateMe: (payload: { username?: string; bio?: string; avatar_color?: string; phone?: string }) =>
      request<{ user: UserPrivate }>('/users/me', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    suggestions: (limit = 4) =>
      request<{ items: SuggestedUser[] }>(`/users/suggestions?limit=${limit}`),
    follow: (id: number) =>
      request<{ following: boolean; follower_count: number }>(`/users/${id}/follow`, {
        method: 'POST',
      }),
    unfollow: (id: number) =>
      request<{ following: boolean; follower_count: number }>(`/users/${id}/follow`, {
        method: 'DELETE',
      }),
  },
  admin: {
    stats: () => request<AdminStats>('/admin/stats'),
    users: (params: { q?: string; page?: number; page_size?: number }) =>
      request<AdminList<AdminUser>>(`/admin/users${postQuery(params)}`),
    updateUser: (id: number, payload: { is_active?: boolean; role?: 'user' | 'admin' }) =>
      request<{ user: AdminUser }>(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    posts: (params: {
      q?: string;
      status?: 'all' | 'active' | 'takedown' | 'deleted';
      page?: number;
      page_size?: number;
    }) => request<AdminList<AdminPost>>(`/admin/posts${postQuery(params)}`),
    takedownPost: (id: number, reason?: string) =>
      request<{ post: AdminPost }>(`/admin/posts/${id}/takedown`, {
        method: 'POST',
        body: JSON.stringify(reason ? { reason } : {}),
      }),
    untakedownPost: (id: number) =>
      request<{ post: AdminPost }>(`/admin/posts/${id}/untakedown`, { method: 'POST' }),
    softDeletePost: (id: number) =>
      request<{ post: AdminPost }>(`/admin/posts/${id}/soft-delete`, { method: 'POST' }),
    restorePost: (id: number) =>
      request<{ post: AdminPost }>(`/admin/posts/${id}/restore`, { method: 'POST' }),
    hardDeletePost: (id: number) =>
      request<{ ok: boolean }>(`/admin/posts/${id}`, { method: 'DELETE' }),
    comments: (params: {
      q?: string;
      status?: 'all' | 'active' | 'deleted';
      post_id?: number;
      page?: number;
      page_size?: number;
    }) => request<AdminList<AdminComment>>(`/admin/comments${postQuery(params)}`),
    softDeleteComment: (id: number) =>
      request<{ ok: boolean; comment_count: number }>(`/admin/comments/${id}/soft-delete`, {
        method: 'POST',
      }),
    restoreComment: (id: number) =>
      request<{ ok: boolean; comment_count: number }>(`/admin/comments/${id}/restore`, {
        method: 'POST',
      }),
    hardDeleteComment: (id: number) =>
      request<{ ok: boolean }>(`/admin/comments/${id}`, { method: 'DELETE' }),
    notifications: (params: {
      q?: string;
      status?: 'all' | 'active' | 'inactive';
      page?: number;
      page_size?: number;
    }) => request<AdminNotificationList>(`/admin/notifications${postQuery(params)}`),
    notification: (id: number) => request<{ notification: AdminNotification }>(`/admin/notifications/${id}`),
    createNotification: (payload: AdminNotificationPayload) =>
      request<{ notification: AdminNotification }>('/admin/notifications', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    updateNotification: (id: number, payload: Partial<AdminNotificationPayload>) =>
      request<{ notification: AdminNotification }>(`/admin/notifications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    deleteNotification: (id: number) =>
      request<{ ok: boolean }>(`/admin/notifications/${id}`, { method: 'DELETE' }),
    toggleNotification: (id: number, is_active?: boolean) =>
      request<{ notification: AdminNotification }>(`/admin/notifications/${id}/toggle`, {
        method: 'POST',
        body: JSON.stringify(is_active === undefined ? {} : { is_active }),
      }),
    botKeys: () => request<AdminBotKeyList>('/admin/bot-keys'),
    createBotKey: (name: string) =>
      request<{ key: string; bot_key: AdminBotKey }>('/admin/bot-keys', {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    toggleBotKey: (id: number, is_active: boolean) =>
      request<{ bot_key: AdminBotKey }>(`/admin/bot-keys/${id}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ is_active }),
      }),
    deleteBotKey: (id: number) =>
      request<{ ok: boolean }>(`/admin/bot-keys/${id}`, { method: 'DELETE' }),
  },
};

/** 直传阿里云 OSS（不携带站内 Cookie），返回上传进度 0-100。 */
export function uploadFileToOss(
  uploadUrl: string,
  method: string,
  headers: Record<string, string>,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, uploadUrl);
    Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new ApiError(`文件上传到云存储失败（${xhr.status}）`, xhr.status));
      }
    };
    xhr.onerror = () => reject(new ApiError('文件上传失败，请检查网络后重试', 0));
    xhr.onabort = () => reject(new ApiError('上传已取消', 0));
    xhr.send(file);
  });
}
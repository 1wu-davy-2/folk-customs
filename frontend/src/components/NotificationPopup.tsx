import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { cx } from '../utils';
import type { NotificationLevel, UserNotification } from '../types';

const READ_STORAGE_KEY = 'guatian_notification_reads';

function readLocalIds(): number[] {
  try {
    const raw = window.localStorage.getItem(READ_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is number => typeof value === 'number' && Number.isFinite(value),
    );
  } catch {
    return [];
  }
}

function saveLocalIds(ids: number[]): void {
  try {
    window.localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // 本地存储不可用时静默兜底，不阻断队列流程。
  }
}

const LEVEL_META: Record<
  NotificationLevel,
  { label: string; icon: typeof Info; cardClass: string }
> = {
  info: { label: '通知', icon: Info, cardClass: 'notif-card--info' },
  success: { label: '喜报', icon: CheckCircle2, cardClass: 'notif-card--success' },
  warning: { label: '重要提醒', icon: AlertTriangle, cardClass: 'notif-card--warning' },
};

/**
 * 全局通知弹窗：仅在主布局（!hideChrome）内挂载，auth 页与 /admin 不弹。
 * 等待 auth loading 结束后再拉取；登录/退出/切账号重置队列并重新请求。
 */
export function NotificationPopup() {
  const { user, loading } = useAuth();
  const [queue, setQueue] = useState<UserNotification[]>([]);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    setQueue([]);
    setIndex(0);

    api.notifications
      .unread()
      .then((res) => {
        if (cancelled) return;
        let items: UserNotification[] = Array.isArray(res.items) ? res.items : [];
        if (!user) {
          const readIds = new Set(readLocalIds());
          items = items.filter((n) => !readIds.has(n.id));
        }
        setQueue(items);
        setIndex(0);
      })
      .catch((err) => {
        if (!cancelled) console.warn('通知加载失败', err);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleClose = useCallback(
    async (item: UserNotification) => {
      if (user) {
        try {
          await api.notifications.markRead(item.id);
        } catch (err) {
          // 已读上报失败不阻断队列，仅记录。
          console.warn('标记通知已读失败', err);
        }
      } else {
        saveLocalIds([...readLocalIds(), item.id]);
      }
      const next = queue.filter((n) => n.id !== item.id);
      setQueue(next);
      setIndex(next.length === 0 ? 0 : Math.min(index, next.length - 1));
    },
    [user, queue, index],
  );

  const current = queue[index];

  // Esc 关闭 + 锁定背景滚动
  useEffect(() => {
    if (!current) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void handleClose(current);
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [current, handleClose]);

  if (!current) return null;

  const meta = LEVEL_META[current.level] ?? LEVEL_META.info;
  const Icon = meta.icon;

  return (
    <div
      className="notif-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) void handleClose(current);
      }}
    >
      <div
        className={cx('notif-card', meta.cardClass)}
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-title"
      >
        <button
          type="button"
          className="notif-close"
          aria-label="关闭通知"
          onClick={() => void handleClose(current)}
        >
          <X size={16} />
        </button>

        <div className="notif-head">
          <span className="notif-icon" aria-hidden="true">
            <Icon size={20} />
          </span>
          <div className="notif-head-text">
            <span className="notif-label">{meta.label}</span>
            <span className="notif-count">
              {index + 1} / {queue.length}
            </span>
          </div>
        </div>

        <h2 id="notif-title" className="notif-title">
          {current.title}
        </h2>
        <p className="notif-body">{current.content}</p>

        <div className="notif-actions">
          <button
            type="button"
            className="notif-btn"
            onClick={() => void handleClose(current)}
          >
            我知道了
          </button>
        </div>
      </div>
    </div>
  );
}

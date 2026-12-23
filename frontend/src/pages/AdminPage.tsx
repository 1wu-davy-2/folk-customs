import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Ban,
  Bell,
  Bold,
  Bot,
  Code,
  Code2,
  Copy,
  FileText,
  Heading2,
  Image as ImageIcon,
  Italic,
  KeyRound,
  LayoutDashboard,
  Link as LinkIcon,
  List,
  ListOrdered,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  Power,
  PowerOff,
  Quote,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Strikethrough,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { api, uploadFileToOss } from '../api';
import { Brand } from '../components/Brand';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MarkdownView, markdownToPlainText } from '../components/MarkdownView';
import { PageLoader } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  AdminBotKey,
  AdminBotKeyList,
  AdminComment,
  AdminList,
  AdminNotification,
  AdminPost,
  AdminStats,
  AdminUser,
  NotificationEffectiveStatus,
  NotificationLevel,
  UploadConfig,
} from '../types';
import { cx, excerptOf, formatCount, formatDate, formatRelativeTime, getErrorMessage } from '../utils';

type AdminTab = 'overview' | 'users' | 'posts' | 'comments' | 'notifications' | 'bot-keys';
type PostStatusFilter = 'all' | 'active' | 'takedown' | 'deleted';
type CommentStatusFilter = 'all' | 'active' | 'deleted';
type NotifStatusFilter = 'all' | 'active' | 'inactive';

type ConfirmState =
  | { kind: 'user'; user: AdminUser }
  | {
      kind: 'post-soft' | 'post-restore' | 'post-hard' | 'post-takedown' | 'post-untakedown';
      post: AdminPost;
    }
  | { kind: 'comment-soft' | 'comment-restore' | 'comment-hard'; comment: AdminComment }
  | { kind: 'notification-delete'; notification: AdminNotification }
  | { kind: 'bot-key-delete'; botKey: AdminBotKey };

interface NotifFormState {
  title: string;
  content: string;
  level: NotificationLevel;
  is_active: boolean;
  start_at: string;
  end_at: string;
}

interface NotifImageItem {
  key: string;
  object_key?: string;
  url: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  uploading?: boolean;
  progress?: number;
  error?: string;
  isNew?: boolean;
}

const POST_PAGE_SIZE = 10;
const USER_PAGE_SIZE = 20;
const COMMENT_PAGE_SIZE = 20;
const NOTIF_PAGE_SIZE = 10;

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 非 HTTPS 或权限受限时退回 execCommand
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
const MAX_NOTIF_IMAGES = 9;
const NOTIF_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';
const NOTIF_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const NOTIF_STATUS_META: Record<NotificationEffectiveStatus, { label: string; cls: string }> = {
  active: { label: '展示中', cls: 'badge-active' },
  scheduled: { label: '未开始', cls: 'badge-scheduled' },
  ended: { label: '已结束', cls: 'badge-ended' },
  inactive: { label: '已停用', cls: 'badge-inactive' },
};

const NOTIF_LEVEL_OPTIONS: { value: NotificationLevel; label: string }[] = [
  { value: 'info', label: '通知' },
  { value: 'success', label: '喜报' },
  { value: 'warning', label: '重要提醒' },
];

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 服务端 ISO(UTC) → datetime-local 本地显示值（YYYY-MM-DDTHH:mm）。 */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}`;
}

/** datetime-local 本地值 → ISO UTC 字符串；空值返回 null。 */
function toIsoFromLocal(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/** 本地时区格式化展示（列表时间段列）。 */
function formatDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}`;
}

export function AdminPage() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [tab, setTab] = useState<AdminTab>('overview');

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);

  const [users, setUsers] = useState<AdminList<AdminUser> | null>(null);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userInput, setUserInput] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [userPage, setUserPage] = useState(1);

  const [posts, setPosts] = useState<AdminList<AdminPost> | null>(null);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postInput, setPostInput] = useState('');
  const [postQuery, setPostQuery] = useState('');
  const [postStatus, setPostStatus] = useState<PostStatusFilter>('all');
  const [postPage, setPostPage] = useState(1);

  const [comments, setComments] = useState<AdminList<AdminComment> | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentInput, setCommentInput] = useState('');
  const [commentQuery, setCommentQuery] = useState('');
  const [commentStatus, setCommentStatus] = useState<CommentStatusFilter>('all');
  const [commentPage, setCommentPage] = useState(1);

  const [notifications, setNotifications] = useState<AdminList<AdminNotification> | null>(null);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notifInput, setNotifInput] = useState('');
  const [notifQuery, setNotifQuery] = useState('');
  const [notifStatus, setNotifStatus] = useState<NotifStatusFilter>('all');
  const [notifPage, setNotifPage] = useState(1);

  const [notifModal, setNotifModal] = useState<{ mode: 'create' } | { mode: 'edit'; notification: AdminNotification } | null>(null);
  const [notifForm, setNotifForm] = useState<NotifFormState>({
    title: '',
    content: '',
    level: 'info',
    is_active: true,
    start_at: '',
    end_at: '',
  });
  const [notifFormError, setNotifFormError] = useState('');
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifImages, setNotifImages] = useState<NotifImageItem[]>([]);
  const [notifUploadConfig, setNotifUploadConfig] = useState<UploadConfig | null>(null);
  const [notifConfigError, setNotifConfigError] = useState('');
  const [notifPreviewTab, setNotifPreviewTab] = useState<'edit' | 'preview'>('edit');
  const contentTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const notifFileInputRef = useRef<HTMLInputElement | null>(null);

  const [botKeys, setBotKeys] = useState<AdminBotKeyList | null>(null);
  const [botKeysLoading, setBotKeysLoading] = useState(false);
  const [botKeyModalOpen, setBotKeyModalOpen] = useState(false);
  const [botKeyName, setBotKeyName] = useState('舆情机器人');
  const [botKeySaving, setBotKeySaving] = useState(false);
  const [botKeyError, setBotKeyError] = useState('');
  const [createdBotKey, setCreatedBotKey] = useState<{ key: string; name: string } | null>(null);

  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      const res = await api.admin.stats();
      setStats(res);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setStatsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  // 搜索防抖
  useEffect(() => {
    const t = window.setTimeout(() => {
      setUserQuery(userInput.trim());
      setUserPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [userInput]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPostQuery(postInput.trim());
      setPostPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [postInput]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setCommentQuery(commentInput.trim());
      setCommentPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [commentInput]);

  // 通知搜索防抖
  useEffect(() => {
    const t = window.setTimeout(() => {
      setNotifQuery(notifInput.trim());
      setNotifPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [notifInput]);

  // 用户列表
  useEffect(() => {
    let cancelled = false;
    setUsersLoading(true);
    api.admin
      .users({ q: userQuery, page: userPage, page_size: USER_PAGE_SIZE })
      .then((res) => {
        if (!cancelled) setUsers(res);
      })
      .catch((err) => {
        if (!cancelled) toast(getErrorMessage(err), 'error');
      })
      .finally(() => {
        if (!cancelled) setUsersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userQuery, userPage, toast]);

  // 帖子列表
  useEffect(() => {
    let cancelled = false;
    setPostsLoading(true);
    api.admin
      .posts({ q: postQuery, status: postStatus, page: postPage, page_size: POST_PAGE_SIZE })
      .then((res) => {
        if (!cancelled) setPosts(res);
      })
      .catch((err) => {
        if (!cancelled) toast(getErrorMessage(err), 'error');
      })
      .finally(() => {
        if (!cancelled) setPostsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [postQuery, postStatus, postPage, toast]);

  // 评论列表
  useEffect(() => {
    let cancelled = false;
    setCommentsLoading(true);
    api.admin
      .comments({ q: commentQuery, status: commentStatus, page: commentPage, page_size: COMMENT_PAGE_SIZE })
      .then((res) => {
        if (!cancelled) setComments(res);
      })
      .catch((err) => {
        if (!cancelled) toast(getErrorMessage(err), 'error');
      })
      .finally(() => {
        if (!cancelled) setCommentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [commentQuery, commentStatus, commentPage, toast]);

  // 通知列表
  useEffect(() => {
    let cancelled = false;
    setNotificationsLoading(true);
    api.admin
      .notifications({ q: notifQuery, status: notifStatus, page: notifPage, page_size: NOTIF_PAGE_SIZE })
      .then((res) => {
        if (!cancelled) setNotifications(res);
      })
      .catch((err) => {
        if (!cancelled) toast(getErrorMessage(err), 'error');
      })
      .finally(() => {
        if (!cancelled) setNotificationsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notifQuery, notifStatus, notifPage, toast]);

  const refreshUsers = useCallback(async () => {
    try {
      const res = await api.admin.users({ q: userQuery, page: userPage, page_size: USER_PAGE_SIZE });
      setUsers(res);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    }
  }, [userQuery, userPage, toast]);

  const refreshPosts = useCallback(async () => {
    try {
      const res = await api.admin.posts({
        q: postQuery,
        status: postStatus,
        page: postPage,
        page_size: POST_PAGE_SIZE,
      });
      setPosts(res);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    }
  }, [postQuery, postStatus, postPage, toast]);

  const refreshComments = useCallback(async () => {
    try {
      const res = await api.admin.comments({
        q: commentQuery,
        status: commentStatus,
        page: commentPage,
        page_size: COMMENT_PAGE_SIZE,
      });
      setComments(res);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    }
  }, [commentQuery, commentStatus, commentPage, toast]);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await api.admin.notifications({
        q: notifQuery,
        status: notifStatus,
        page: notifPage,
        page_size: NOTIF_PAGE_SIZE,
      });
      setNotifications(res);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    }
  }, [notifQuery, notifStatus, notifPage, toast]);

  const loadBotKeys = useCallback(async () => {
    setBotKeysLoading(true);
    try {
      const res = await api.admin.botKeys();
      setBotKeys(res);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setBotKeysLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (tab === 'bot-keys') void loadBotKeys();
  }, [tab, loadBotKeys]);

  const openBotKeyModal = () => {
    setBotKeyName('舆情机器人');
    setBotKeyError('');
    setBotKeyModalOpen(true);
  };

  const closeBotKeyModal = () => {
    if (botKeySaving) return;
    setBotKeyModalOpen(false);
  };

  const submitBotKey = async () => {
    const name = botKeyName.trim();
    if (!name) {
      setBotKeyError('请输入秘钥备注名称');
      return;
    }
    setBotKeySaving(true);
    setBotKeyError('');
    try {
      const res = await api.admin.createBotKey(name);
      setBotKeyModalOpen(false);
      setCreatedBotKey({ key: res.key, name: res.bot_key.name });
      toast('机器人秘钥已生成');
      await loadBotKeys();
    } catch (err) {
      setBotKeyError(getErrorMessage(err));
    } finally {
      setBotKeySaving(false);
    }
  };

  const copyCreatedBotKey = async () => {
    if (!createdBotKey) return;
    const ok = await copyToClipboard(createdBotKey.key);
    toast(ok ? '已复制到剪贴板' : '复制失败，请手动选中复制', ok ? 'info' : 'error');
  };

  const handleToggleBotKey = async (key: AdminBotKey) => {
    try {
      await api.admin.toggleBotKey(key.id, !key.is_active);
      toast(key.is_active ? '机器人秘钥已停用' : '机器人秘钥已启用');
      await loadBotKeys();
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      toast('已退出管理端', 'info');
      navigate('/');
    } catch {
      toast('退出登录失败，请再试一次', 'error');
    }
  };

  const loadNotifUploadConfig = useCallback(async () => {
    setNotifConfigError('');
    try {
      const res = await api.uploads.config();
      setNotifUploadConfig(res);
    } catch (err) {
      setNotifConfigError(getErrorMessage(err, '图片上传服务暂时不可用'));
    }
  }, []);

  const revokeNotifImageUrls = useCallback((list: NotifImageItem[]) => {
    list.forEach((item) => {
      if (item.isNew && item.url) URL.revokeObjectURL(item.url);
    });
  }, []);

  const openCreateNotif = () => {
    const now = new Date();
    const end = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
    setNotifForm({
      title: '',
      content: '',
      level: 'info',
      is_active: true,
      start_at: toLocalInput(now.toISOString()),
      end_at: toLocalInput(end.toISOString()),
    });
    setNotifImages([]);
    setNotifFormError('');
    setNotifPreviewTab('edit');
    void loadNotifUploadConfig();
    setNotifModal({ mode: 'create' });
  };

  const openEditNotif = (notification: AdminNotification) => {
    setNotifForm({
      title: notification.title,
      content: notification.content,
      level: notification.level,
      is_active: notification.is_active,
      start_at: toLocalInput(notification.start_at),
      end_at: toLocalInput(notification.end_at),
    });
    setNotifImages(
      (notification.images ?? []).map((img, idx) => ({
        key: `existing-${img.object_key || idx}`,
        object_key: img.object_key,
        url: img.url,
        original_name: img.original_name || '',
        mime_type: img.mime_type || '',
        size_bytes: 0,
      })),
    );
    setNotifFormError('');
    setNotifPreviewTab('edit');
    void loadNotifUploadConfig();
    setNotifModal({ mode: 'edit', notification });
  };

  const closeNotifModal = () => {
    if (notifSaving) return;
    revokeNotifImageUrls(notifImages);
    setNotifImages([]);
    setNotifModal(null);
    setNotifFormError('');
  };

  const removeNotifImage = (key: string) => {
    setNotifImages((prev) => {
      const target = prev.find((it) => it.key === key);
      if (target?.isNew && target.url) URL.revokeObjectURL(target.url);
      return prev.filter((it) => it.key !== key);
    });
  };

  const handleNotifFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (notifFileInputRef.current) notifFileInputRef.current.value = '';
    if (!notifUploadConfig?.enabled) {
      toast('图片上传服务尚未配置，暂时无法上传图片', 'info');
      return;
    }
    const maxMb = notifUploadConfig.max_image_mb || 10;
    const room = MAX_NOTIF_IMAGES - notifImages.length;
    if (room <= 0) {
      toast(`最多上传 ${MAX_NOTIF_IMAGES} 张图片`, 'info');
      return;
    }
    const allFiles = Array.from(fileList);
    if (allFiles.length > room) {
      toast(`最多上传 ${MAX_NOTIF_IMAGES} 张图片`, 'info');
    }
    const files = allFiles.slice(0, room);

    for (const file of files) {
      if (!NOTIF_IMAGE_TYPES.includes(file.type)) {
        toast(`不支持的文件类型：${file.name}`, 'error');
        continue;
      }
      if (file.size <= 0) {
        toast(`${file.name} 是空文件`, 'error');
        continue;
      }
      if (file.size > maxMb * 1024 * 1024) {
        toast(`${file.name} 超过 ${maxMb}MB 限制`, 'error');
        continue;
      }

      const previewUrl = URL.createObjectURL(file);
      const localKey = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setNotifImages((prev) => [
        ...prev,
        {
          key: localKey,
          url: previewUrl,
          original_name: file.name,
          mime_type: file.type,
          size_bytes: file.size,
          uploading: true,
          progress: 0,
          isNew: true,
        },
      ]);

      try {
        const presign = await api.uploads.presign({
          filename: file.name,
          content_type: file.type,
          size_bytes: file.size,
          media_type: 'image',
          purpose: 'notification',
        });
        await uploadFileToOss(
          presign.upload_url,
          presign.method,
          presign.headers,
          file,
          (pct) => {
            setNotifImages((prev) =>
              prev.map((it) => (it.key === localKey ? { ...it, progress: pct } : it)),
            );
          },
        );
        setNotifImages((prev) =>
          prev.map((it) =>
            it.key === localKey
              ? {
                  ...it,
                  uploading: false,
                  object_key: presign.object_key,
                  mime_type: presign.mime_type || it.mime_type,
                  progress: 100,
                }
              : it,
          ),
        );
      } catch (err) {
        const message = getErrorMessage(err, '上传失败，请重试');
        setNotifImages((prev) =>
          prev.map((it) => (it.key === localKey ? { ...it, uploading: false, error: message } : it)),
        );
      }
    }
  };

  // ---------- Markdown 工具栏 ----------
  const applyPair = (left: string, right: string, placeholder: string) => {
    const el = contentTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = notifForm.content.slice(start, end) || placeholder;
    const next = `${notifForm.content.slice(0, start)}${left}${selected}${right}${notifForm.content.slice(end)}`;
    setNotifForm((f) => ({ ...f, content: next }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + left.length, start + left.length + selected.length);
    });
  };

  const applyLinePrefix = (prefix: string) => {
    const el = contentTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const lineStart = notifForm.content.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const block = notifForm.content.slice(lineStart, end);
    const lines = block.split('\n').map((l) => (l.startsWith(prefix) ? l : prefix + l));
    const nextBlock = lines.join('\n');
    const next = notifForm.content.slice(0, lineStart) + nextBlock + notifForm.content.slice(end);
    setNotifForm((f) => ({ ...f, content: next }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(lineStart, lineStart + nextBlock.length);
    });
  };

  const applyCodeBlock = () => {
    const el = contentTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = notifForm.content.slice(start, end) || '代码内容';
    const insert = `\n\`\`\`\n${selected}\n\`\`\`\n`;
    const next = notifForm.content.slice(0, start) + insert + notifForm.content.slice(end);
    setNotifForm((f) => ({ ...f, content: next }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + insert.length, start + insert.length);
    });
  };

  const notifToolbar = [
    { icon: Heading2, title: '标题（## ）', action: () => applyLinePrefix('## ') },
    { icon: Bold, title: '加粗', action: () => applyPair('**', '**', '加粗文字') },
    { icon: Italic, title: '斜体', action: () => applyPair('*', '*', '斜体文字') },
    { icon: Strikethrough, title: '删除线', action: () => applyPair('~~', '~~', '删除文字') },
    { icon: Quote, title: '引用', action: () => applyLinePrefix('> ') },
    { icon: List, title: '无序列表', action: () => applyLinePrefix('- ') },
    { icon: ListOrdered, title: '有序列表', action: () => applyLinePrefix('1. ') },
    { icon: Code, title: '行内代码', action: () => applyPair('`', '`', 'code') },
    { icon: Code2, title: '代码块', action: applyCodeBlock },
    { icon: LinkIcon, title: '链接', action: () => applyPair('[', '](https://)', '链接文字') },
    { icon: ImageIcon, title: '图片', action: () => applyPair('![', '](https://)', '图片描述') },
  ];

  const submitNotif = async () => {
    const title = notifForm.title.trim();
    const content = notifForm.content.trim();
    if (!title) {
      setNotifFormError('请输入通知标题');
      return;
    }
    if (title.length > 80) {
      setNotifFormError('标题最多 80 个字符');
      return;
    }
    if (!content) {
      setNotifFormError('请输入通知正文');
      return;
    }
    if (content.length > 2000) {
      setNotifFormError('正文最多 2000 个字符');
      return;
    }

    const startIso = toIsoFromLocal(notifForm.start_at);
    const endIso = toIsoFromLocal(notifForm.end_at);
    if (startIso && endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setNotifFormError('结束时间必须晚于开启时间');
      return;
    }
    if (notifImages.some((it) => it.uploading)) {
      setNotifFormError('图片还在上传中，请稍候再提交');
      return;
    }
    const failed = notifImages.find((it) => it.error);
    if (failed) {
      setNotifFormError('存在上传失败的图片，请移除后再提交');
      return;
    }

    const imagesPayload = notifImages
      .filter((it) => it.object_key)
      .map((it) => ({
        object_key: it.object_key as string,
        original_name: it.original_name,
        mime_type: it.mime_type,
        size_bytes: it.size_bytes,
      }));

    setNotifSaving(true);
    try {
      const payload = {
        title,
        content,
        level: notifForm.level,
        is_active: notifForm.is_active,
        start_at: startIso,
        end_at: endIso,
        images: imagesPayload,
      };
      if (notifModal?.mode === 'edit') {
        await api.admin.updateNotification(notifModal.notification.id, payload);
        toast('通知已更新');
      } else {
        await api.admin.createNotification(payload);
        toast('通知已发布');
      }
      revokeNotifImageUrls(notifImages);
      setNotifImages([]);
      setNotifModal(null);
      await refreshNotifications();
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setNotifSaving(false);
    }
  };

  const handleToggleNotif = async (notification: AdminNotification) => {
    try {
      await api.admin.toggleNotification(notification.id);
      toast(notification.is_active ? '通知已停用' : '通知已启用');
      await refreshNotifications();
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    }
  };

  // 通知表单模态：Esc 关闭
  useEffect(() => {
    if (!notifModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !notifSaving) closeNotifModal();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifModal, notifSaving]);

  // 机器人秘钥新建弹窗：Esc 关闭
  useEffect(() => {
    if (!botKeyModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !botKeySaving) setBotKeyModalOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [botKeyModalOpen, botKeySaving]);

  const handleConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      switch (confirm.kind) {
        case 'user': {
          const target = confirm.user;
          await api.admin.updateUser(target.id, { is_active: !target.is_active });
          toast(target.is_active ? '账号已停用' : '账号已启用');
          await refreshUsers();
          await loadStats();
          break;
        }
        case 'post-soft':
          await api.admin.softDeletePost(confirm.post.id);
          toast('帖子已软删除');
          await refreshPosts();
          await loadStats();
          break;
        case 'post-takedown':
          await api.admin.takedownPost(confirm.post.id, confirm.post.takedown_reason ?? undefined);
          toast('帖子已违规下架');
          await refreshPosts();
          await loadStats();
          break;
        case 'post-untakedown':
          await api.admin.untakedownPost(confirm.post.id);
          toast('帖子已恢复上架');
          await refreshPosts();
          await loadStats();
          break;
        case 'post-restore':
          await api.admin.restorePost(confirm.post.id);
          toast('帖子已恢复');
          await refreshPosts();
          await loadStats();
          break;
        case 'post-hard':
          await api.admin.hardDeletePost(confirm.post.id);
          toast('帖子已彻底删除');
          await refreshPosts();
          await loadStats();
          break;
        case 'comment-soft':
          await api.admin.softDeleteComment(confirm.comment.id);
          toast('评论已软删除');
          await refreshComments();
          await loadStats();
          break;
        case 'comment-restore':
          await api.admin.restoreComment(confirm.comment.id);
          toast('评论已恢复');
          await refreshComments();
          await loadStats();
          break;
        case 'comment-hard':
          await api.admin.hardDeleteComment(confirm.comment.id);
          toast('评论已彻底删除');
          await refreshComments();
          await loadStats();
          break;
        case 'notification-delete':
          await api.admin.deleteNotification(confirm.notification.id);
          toast('通知已删除');
          await refreshNotifications();
          break;
        case 'bot-key-delete':
          await api.admin.deleteBotKey(confirm.botKey.id);
          toast('机器人秘钥已删除');
          await loadBotKeys();
          break;
      }
      setConfirm(null);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setConfirmBusy(false);
    }
  };

  const confirmMeta = useMemo(() => {
    if (!confirm) return null;
    switch (confirm.kind) {
      case 'user': {
        const target = confirm.user;
        return {
          title: target.is_active ? '停用这个账号？' : '启用这个账号？',
          description: target.is_active
            ? `停用后「${target.username}」将无法登录，其内容对普通用户不再可见。`
            : `启用后「${target.username}」可以重新登录瓜田。`,
          confirmText: target.is_active ? '确认停用' : '确认启用',
        };
      }
      case 'post-soft':
        return {
          title: '软删除这颗瓜？',
          description: `「${confirm.post.title}」删除后对其他瓜友不可见，管理员仍可在管理端查看或恢复。`,
          confirmText: '确认软删除',
        };
      case 'post-takedown':
        return {
          title: '违规下架这颗瓜？',
          description: `下架后「${confirm.post.title}」对普通用户与作者完全隐藏，不再参与列表、搜索与互动；之后可在管理端恢复上架。`,
          confirmText: '确认下架',
        };
      case 'post-untakedown':
        return {
          title: '恢复上架这颗瓜？',
          description: `恢复后「${confirm.post.title}」将重新对普通用户可见，点赞、收藏与评论保持各自状态。`,
          confirmText: '确认恢复上架',
        };
      case 'post-restore':
        return {
          title: '恢复这颗瓜？',
          description: `恢复后「${confirm.post.title}」将重新对普通用户可见，评论保持各自状态。`,
          confirmText: '确认恢复',
        };
      case 'post-hard':
        return {
          title: '彻底删除这颗瓜？',
          description: `「${confirm.post.title}」将被物理删除，其评论、点赞与收藏一并清除，无法恢复。`,
          confirmText: '彻底删除',
        };
      case 'comment-soft':
        return {
          title: '软删除这条评论？',
          description: '该评论及其后代回复将被软删除，普通用户不可见，之后可在管理端恢复。',
          confirmText: '确认软删除',
        };
      case 'comment-restore':
        return {
          title: '恢复这条评论？',
          description: '将恢复同批次被删除的评论及其后代回复。',
          confirmText: '确认恢复',
        };
      case 'comment-hard':
        return {
          title: '彻底删除这条评论？',
          description: '该评论及其后代回复将被物理删除，无法恢复。',
          confirmText: '彻底删除',
        };
      case 'notification-delete':
        return {
          title: '删除这条通知？',
          description: `「${confirm.notification.title}」将被物理删除，同时清除所有用户的已读记录，无法恢复。`,
          confirmText: '彻底删除',
        };
      case 'bot-key-delete':
        return {
          title: '删除这个机器人秘钥？',
          description: `删除后「${confirm.botKey.name}」将立即无法调用瓜田接口；它此前发布的瓜会保留为「系统机器人」。`,
          confirmText: '确认删除',
        };
    }
  }, [confirm]);

  const tabs: { key: AdminTab; label: string; icon: typeof Users }[] = [
    { key: 'overview', label: '概览', icon: LayoutDashboard },
    { key: 'users', label: '用户管理', icon: Users },
    { key: 'posts', label: '帖子管理', icon: FileText },
    { key: 'comments', label: '评论管理', icon: MessageSquare },
    { key: 'notifications', label: '通知管理', icon: Bell },
    { key: 'bot-keys', label: '机器人秘钥', icon: KeyRound },
  ];

  const renderPager = (
    list: AdminList<unknown> | null,
    page: number,
    setPage: (n: number) => void,
    loading: boolean,
  ) => {
    const total = list?.total ?? 0;
    const hasMore = list?.has_more ?? false;
    return (
      <div className="admin-pager">
        <button
          type="button"
          className="btn btn-soft btn-small"
          disabled={page <= 1 || loading}
          onClick={() => setPage(page - 1)}
        >
          上一页
        </button>
        <span className="admin-pager-info">
          第 {page} 页 · 共 {formatCount(total)} 条
        </span>
        <button
          type="button"
          className="btn btn-soft btn-small"
          disabled={!hasMore || loading}
          onClick={() => setPage(page + 1)}
        >
          下一页
        </button>
      </div>
    );
  };

  const onPostStatusChange = (v: PostStatusFilter) => {
    setPostStatus(v);
    setPostPage(1);
  };

  const onCommentStatusChange = (v: CommentStatusFilter) => {
    setCommentStatus(v);
    setCommentPage(1);
  };

  const onNotifStatusChange = (v: NotifStatusFilter) => {
    setNotifStatus(v);
    setNotifPage(1);
  };

  const renderPostStatusFilter = (
    value: PostStatusFilter,
    onChange: (v: PostStatusFilter) => void,
  ) => (
    <select
      className="admin-select"
      value={value}
      onChange={(event) => onChange(event.target.value as PostStatusFilter)}
      aria-label="帖子状态筛选"
    >
      <option value="all">全部状态</option>
      <option value="active">正常</option>
      <option value="takedown">已下架</option>
      <option value="deleted">已删除</option>
    </select>
  );

  const renderCommentStatusFilter = (
    value: CommentStatusFilter,
    onChange: (v: CommentStatusFilter) => void,
  ) => (
    <select
      className="admin-select"
      value={value}
      onChange={(event) => onChange(event.target.value as CommentStatusFilter)}
      aria-label="评论状态筛选"
    >
      <option value="all">全部状态</option>
      <option value="active">正常</option>
      <option value="deleted">已删除</option>
    </select>
  );

  const renderNotifStatusFilter = (
    value: NotifStatusFilter,
    onChange: (v: NotifStatusFilter) => void,
  ) => (
    <select
      className="admin-select"
      value={value}
      onChange={(event) => onChange(event.target.value as NotifStatusFilter)}
      aria-label="通知状态筛选"
    >
      <option value="all">全部状态</option>
      <option value="active">启用中</option>
      <option value="inactive">已停用</option>
    </select>
  );

  return (
    <div className="admin-page">
      <header className="admin-topbar">
        <div className="admin-topbar-left">
          <Brand compact />
          <span className="admin-topbar-tag">管理端</span>
        </div>
        <div className="admin-topbar-right">
          <span className="admin-current-user">
            <Shield size={15} aria-hidden="true" />
            {user?.username}
          </span>
          <Link to="/" className="admin-back-link">
            <ArrowLeft size={15} aria-hidden="true" />
            返回瓜田
          </Link>
          <button type="button" className="btn btn-soft btn-small" onClick={handleLogout}>
            <LogOut size={15} aria-hidden="true" />
            退出登录
          </button>
        </div>
      </header>

      <div className="admin-body">
        <nav className="admin-tabs" aria-label="管理端导航">
          {tabs.map((tabItem) => {
            const Icon = tabItem.icon;
            return (
              <button
                key={tabItem.key}
                type="button"
                className={cx('admin-tab', tab === tabItem.key && 'active')}
                onClick={() => setTab(tabItem.key)}
              >
                <Icon size={16} aria-hidden="true" />
                {tabItem.label}
              </button>
            );
          })}
        </nav>

        <main className="admin-content">
          {tab === 'overview' && (
            <section className="admin-overview">
              <h1 className="admin-title">站点概览</h1>
              {statsLoading && !stats ? (
                <PageLoader label="正在统计站点数据…" />
              ) : (
                <div className="admin-stat-grid">
                  <div className="admin-stat-card">
                    <span className="admin-stat-label">用户数</span>
                    <strong className="admin-stat-value">{formatCount(stats?.users)}</strong>
                    <span className="admin-stat-hint">活跃 {formatCount(stats?.active_users)} · 管理员 {formatCount(stats?.admins)}</span>
                  </div>
                  <div className="admin-stat-card">
                    <span className="admin-stat-label">帖子数</span>
                    <strong className="admin-stat-value">{formatCount(stats?.posts)}</strong>
                    <span className="admin-stat-hint">已下架 {formatCount(stats?.takedown_posts)} · 已删除 {formatCount(stats?.deleted_posts)}</span>
                  </div>
                  <div className="admin-stat-card">
                    <span className="admin-stat-label">评论数</span>
                    <strong className="admin-stat-value">{formatCount(stats?.comments)}</strong>
                    <span className="admin-stat-hint">已删除 {formatCount(stats?.deleted_comments)}</span>
                  </div>
                </div>
              )}
            </section>
          )}

          {tab === 'users' && (
            <section className="admin-panel">
              <div className="admin-panel-head">
                <h1 className="admin-title">用户管理</h1>
                <div className="admin-toolbar">
                  <div className="admin-search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      value={userInput}
                      onChange={(event) => setUserInput(event.target.value)}
                      placeholder="搜索昵称 / 邮箱 / 手机号"
                      maxLength={80}
                      aria-label="搜索用户"
                    />
                  </div>
                </div>
              </div>

              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>昵称</th>
                      <th>邮箱</th>
                      <th>手机号</th>
                      <th>角色</th>
                      <th>状态</th>
                      <th>发帖</th>
                      <th>评论</th>
                      <th>注册时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usersLoading ? (
                      <tr>
                        <td colSpan={9} className="admin-table-empty">加载中…</td>
                      </tr>
                    ) : !users || users.items.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="admin-table-empty">暂无匹配的用户</td>
                      </tr>
                    ) : (
                      users.items.map((u) => {
                        const isSelf = user?.id === u.id;
                        const locked = u.is_admin || isSelf;
                        return (
                          <tr key={u.id}>
                            <td>
                              <span className="admin-cell-user">
                                <AvatarName username={u.username} color={u.avatar_color} />
                                <span className="admin-cell-username">{u.username}</span>
                              </span>
                            </td>
                            <td className="admin-cell-muted">{u.email}</td>
                            <td className="admin-cell-muted">{u.phone || '—'}</td>
                            <td>
                              {u.is_admin ? (
                                <span className="badge-admin">管理员</span>
                              ) : (
                                <span className="badge-plain">普通用户</span>
                              )}
                            </td>
                            <td>
                              {u.is_active ? (
                                <span className="badge-active">正常</span>
                              ) : (
                                <span className="badge-inactive">已停用</span>
                              )}
                            </td>
                            <td className="admin-cell-num">{formatCount(u.post_count)}</td>
                            <td className="admin-cell-num">{formatCount(u.comment_count)}</td>
                            <td className="admin-cell-muted">{formatDate(u.created_at)}</td>
                            <td>
                              <button
                                type="button"
                                className={cx('admin-action', u.is_active ? 'admin-action-danger' : 'admin-action-safe')}
                                disabled={locked}
                                title={locked ? '管理员账号或本人不可停用' : u.is_active ? '停用账号' : '启用账号'}
                                onClick={() => setConfirm({ kind: 'user', user: u })}
                              >
                                {u.is_active ? <UserCheck size={15} /> : <RotateCcw size={15} />}
                                {u.is_active ? '停用' : '启用'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {renderPager(users, userPage, setUserPage, usersLoading)}
            </section>
          )}

          {tab === 'posts' && (
            <section className="admin-panel">
              <div className="admin-panel-head">
                <h1 className="admin-title">帖子管理</h1>
                <div className="admin-toolbar">
                  <div className="admin-search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      value={postInput}
                      onChange={(event) => setPostInput(event.target.value)}
                      placeholder="搜索标题 / 正文 / 作者"
                      maxLength={80}
                      aria-label="搜索帖子"
                    />
                  </div>
                  {renderPostStatusFilter(postStatus, onPostStatusChange)}
                </div>
              </div>

              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>标题</th>
                      <th>作者</th>
                      <th>分区</th>
                      <th>点赞</th>
                      <th>评论</th>
                      <th>发布时间</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {postsLoading ? (
                      <tr>
                        <td colSpan={8} className="admin-table-empty">加载中…</td>
                      </tr>
                    ) : !posts || posts.items.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="admin-table-empty">暂无匹配的帖子</td>
                      </tr>
                    ) : (
                      posts.items.map((post) => {
                        const deleted = post.is_deleted;
                        const takedown = post.is_takedown && !deleted;
                        return (
                          <tr key={post.id} className={cx(deleted && 'row-deleted', takedown && 'row-takedown')}>
                            <td>
                              <Link to={`/post/${post.id}`} className="admin-cell-title">
                                {post.title}
                              </Link>
                              {post.content && (
                                <span className="admin-cell-excerpt">{excerptOf(post.content, 60)}</span>
                              )}
                            </td>
                            <td className="admin-cell-muted">{post.author.username}</td>
                            <td className="admin-cell-muted">
                              {post.category_emoji} {post.category_label}
                            </td>
                            <td className="admin-cell-num">{formatCount(post.like_count)}</td>
                            <td className="admin-cell-num">{formatCount(post.comment_count)}</td>
                            <td className="admin-cell-muted" title={formatDate(post.created_at)}>
                              {formatRelativeTime(post.created_at)}
                            </td>
                            <td className="status-cell">
                              {deleted ? (
                                <span className="badge-deleted">已删除</span>
                              ) : takedown ? (
                                <span className="badge-takedown">
                                  <Ban size={13} />
                                  已下架
                                </span>
                              ) : (
                                <span className="badge-active">正常</span>
                              )}
                            </td>
                            <td className="actions-cell">
                              <div className="admin-row-actions">
                                {deleted ? (
                                  <button
                                    type="button"
                                    className="admin-action admin-action-safe"
                                    onClick={() => setConfirm({ kind: 'post-restore', post })}
                                  >
                                    <RotateCcw size={15} />
                                    恢复
                                  </button>
                                ) : takedown ? (
                                  <button
                                    type="button"
                                    className="admin-action admin-action-safe"
                                    onClick={() => setConfirm({ kind: 'post-untakedown', post })}
                                  >
                                    <ShieldCheck size={15} />
                                    恢复上架
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="admin-action admin-action-danger"
                                    onClick={() => setConfirm({ kind: 'post-takedown', post })}
                                  >
                                    <Ban size={15} />
                                    违规下架
                                  </button>
                                )}
                                {!deleted && (
                                  <button
                                    type="button"
                                    className="admin-action admin-action-danger"
                                    onClick={() => setConfirm({ kind: 'post-soft', post })}
                                  >
                                    <Trash2 size={15} />
                                    软删除
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="admin-action admin-action-danger"
                                  onClick={() => setConfirm({ kind: 'post-hard', post })}
                                >
                                  <Trash2 size={15} />
                                  彻底删除
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {renderPager(posts, postPage, setPostPage, postsLoading)}
            </section>
          )}

          {tab === 'comments' && (
            <section className="admin-panel">
              <div className="admin-panel-head">
                <h1 className="admin-title">评论管理</h1>
                <div className="admin-toolbar">
                  <div className="admin-search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      value={commentInput}
                      onChange={(event) => setCommentInput(event.target.value)}
                      placeholder="搜索评论内容 / 作者"
                      maxLength={80}
                      aria-label="搜索评论"
                    />
                  </div>
                  {renderCommentStatusFilter(commentStatus, onCommentStatusChange)}
                </div>
              </div>

              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>内容</th>
                      <th>作者</th>
                      <th>所属帖子</th>
                      <th>发布时间</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {commentsLoading ? (
                      <tr>
                        <td colSpan={6} className="admin-table-empty">加载中…</td>
                      </tr>
                    ) : !comments || comments.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="admin-table-empty">暂无匹配的评论</td>
                      </tr>
                    ) : (
                      comments.items.map((comment) => (
                        <tr key={comment.id} className={cx(comment.is_deleted && 'row-deleted')}>
                          <td>
                            <span className="admin-cell-excerpt">{excerptOf(comment.content, 80)}</span>
                          </td>
                          <td className="admin-cell-muted">
                            <span className="admin-cell-author">
                              {comment.author.username}
                              {(comment.author.is_bot || comment.author.id < 0) && (
                                <span className="badge-bot">
                                  <Bot size={12} />
                                  机器人
                                </span>
                              )}
                            </span>
                          </td>
                          <td>
                            <Link to={`/post/${comment.post_id}`} className="admin-cell-title">
                              {comment.post_title}
                            </Link>
                          </td>
                          <td className="admin-cell-muted" title={formatDate(comment.created_at)}>
                            {formatRelativeTime(comment.created_at)}
                          </td>
                          <td>
                            {comment.is_deleted ? (
                              <span className="badge-deleted">已删除</span>
                            ) : (
                              <span className="badge-active">正常</span>
                            )}
                          </td>
                          <td>
                            <div className="admin-row-actions">
                              {comment.is_deleted ? (
                                <button
                                  type="button"
                                  className="admin-action admin-action-safe"
                                  onClick={() => setConfirm({ kind: 'comment-restore', comment })}
                                >
                                  <RotateCcw size={15} />
                                  恢复
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="admin-action admin-action-danger"
                                  onClick={() => setConfirm({ kind: 'comment-soft', comment })}
                                >
                                  <Trash2 size={15} />
                                  软删除
                                </button>
                              )}
                              <button
                                type="button"
                                className="admin-action admin-action-danger"
                                onClick={() => setConfirm({ kind: 'comment-hard', comment })}
                              >
                                <Trash2 size={15} />
                                彻底删除
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {renderPager(comments, commentPage, setCommentPage, commentsLoading)}
            </section>
          )}

          {tab === 'notifications' && (
            <section className="admin-panel">
              <div className="admin-panel-head">
                <h1 className="admin-title">通知管理</h1>
                <div className="admin-toolbar">
                  <div className="admin-search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      value={notifInput}
                      onChange={(event) => setNotifInput(event.target.value)}
                      placeholder="搜索通知标题 / 正文"
                      maxLength={80}
                      aria-label="搜索通知"
                    />
                  </div>
                  {renderNotifStatusFilter(notifStatus, onNotifStatusChange)}
                  <button type="button" className="btn btn-primary btn-small" onClick={openCreateNotif}>
                    <Plus size={15} aria-hidden="true" />
                    新建通知
                  </button>
                </div>
              </div>

              <div className="admin-table-wrap">
                <table className="admin-table admin-table--notif">
                  <thead>
                    <tr>
                      <th>标题</th>
                      <th>级别</th>
                      <th>时间段</th>
                      <th>状态</th>
                      <th>已读人数</th>
                      <th>更新时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {notificationsLoading ? (
                      <tr>
                        <td colSpan={7} className="admin-table-empty">加载中…</td>
                      </tr>
                    ) : !notifications || notifications.items.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="admin-table-empty">暂无匹配的通知</td>
                      </tr>
                    ) : (
                      notifications.items.map((n) => {
                        const statusMeta = NOTIF_STATUS_META[n.effective_status] ?? NOTIF_STATUS_META.inactive;
                        const summary = markdownToPlainText(n.content);
                        const summaryText = summary.length > 60 ? `${summary.slice(0, 60)}…` : summary;
                        return (
                          <tr key={n.id} className={cx(!n.is_active && 'row-deleted')}>
                            <td>
                              <span className="admin-cell-title">{n.title}</span>
                              {summaryText && (
                                <span className="admin-cell-excerpt">{summaryText}</span>
                              )}
                            </td>
                            <td>
                              {n.level === 'success' ? (
                                <span className="badge-level-success">喜报</span>
                              ) : n.level === 'warning' ? (
                                <span className="badge-level-warning">重要提醒</span>
                              ) : (
                                <span className="badge-level-info">通知</span>
                              )}
                            </td>
                            <td className="admin-cell-notif-time">
                              <span className="notif-time-line">
                                {n.start_at ? formatDateTimeLocal(n.start_at) : '立即生效'}
                              </span>
                              <span className="notif-time-line">
                                {n.end_at ? formatDateTimeLocal(n.end_at) : '不自动结束'}
                              </span>
                            </td>
                            <td>
                              <span className={statusMeta.cls}>{statusMeta.label}</span>
                            </td>
                            <td className="admin-cell-num">{formatCount(n.read_count)}</td>
                            <td className="admin-cell-muted" title={formatDate(n.updated_at)}>
                              {formatRelativeTime(n.updated_at)}
                            </td>
                            <td>
                              <div className="admin-row-actions">
                                <button
                                  type="button"
                                  className="admin-action admin-action-safe"
                                  onClick={() => openEditNotif(n)}
                                >
                                  <Pencil size={15} />
                                  编辑
                                </button>
                                <button
                                  type="button"
                                  className="admin-action admin-action-safe"
                                  onClick={() => handleToggleNotif(n)}
                                >
                                  {n.is_active ? <PowerOff size={15} /> : <Power size={15} />}
                                  {n.is_active ? '停用' : '启用'}
                                </button>
                                <button
                                  type="button"
                                  className="admin-action admin-action-danger"
                                  onClick={() => setConfirm({ kind: 'notification-delete', notification: n })}
                                >
                                  <Trash2 size={15} />
                                  删除
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {renderPager(notifications, notifPage, setNotifPage, notificationsLoading)}
            </section>
          )}

          {tab === 'bot-keys' && (
            <section className="admin-panel bot-keys-panel">
              <div className="admin-panel-head">
                <div>
                  <h1 className="admin-title">机器人秘钥</h1>
                  <p className="admin-panel-desc">
                    供舆情机器人等外部程序调用瓜田接口。用秘钥发布的瓜，在页面上一律显示为「系统机器人」并带机器人标识。
                  </p>
                </div>
                <div className="admin-toolbar">
                  <button type="button" className="btn btn-primary btn-small" onClick={openBotKeyModal}>
                    <Plus size={15} />
                    新建秘钥
                  </button>
                </div>
              </div>

              <div className="bot-key-guide">
                <div className="bot-key-guide-row">
                  <span className="bot-key-guide-label">接口前缀</span>
                  <code>/api/bot/posts</code>
                  <span className="bot-key-guide-dot">·</span>
                  <span className="bot-key-guide-label">鉴权请求头</span>
                  <code>X-Bot-Key: gtbot_...</code>
                  <span className="bot-key-guide-dot">·</span>
                  <span className="bot-key-guide-label">接口手册</span>
                  <code>/api/bot/guide</code>
                </div>
                <p>支持查询、发布、读取、编辑、删除瓜贴，并支持用同一把秘钥调用 <code>/api/uploads/presign</code> 上传图片 / 视频；AI Agent 可直接读取 <code>/api/bot/guide</code> 获取完整调用手册；完整秘钥只在创建时显示一次，请妥善保存。</p>
              </div>

              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>备注名称</th>
                      <th>秘钥前缀</th>
                      <th>状态</th>
                      <th>最近使用</th>
                      <th>创建时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {botKeysLoading ? (
                      <tr>
                        <td colSpan={6} className="admin-table-empty">加载中…</td>
                      </tr>
                    ) : !botKeys || botKeys.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="admin-table-empty">
                          还没有机器人秘钥，点击右上角「新建秘钥」生成一个。
                        </td>
                      </tr>
                    ) : (
                      botKeys.items.map((k) => (
                        <tr key={k.id}>
                          <td>
                            <span className="admin-cell-user">
                              <AvatarName username={k.name} color="#2F64A8" />
                              <span className="admin-cell-username">{k.name}</span>
                            </span>
                          </td>
                          <td>
                            <code className="bot-key-prefix">{k.key_prefix}…</code>
                          </td>
                          <td>
                            {k.is_active ? (
                              <span className="badge-active">启用中</span>
                            ) : (
                              <span className="badge-inactive">已停用</span>
                            )}
                          </td>
                          <td className="admin-cell-muted">
                            {k.last_used_at ? formatRelativeTime(k.last_used_at) : '从未使用'}
                          </td>
                          <td className="admin-cell-muted">
                            {formatDate(k.created_at)}
                            {k.created_by_name ? (
                              <span className="bot-key-creator"> · {k.created_by_name}</span>
                            ) : null}
                          </td>
                          <td>
                            <div className="admin-row-actions">
                              <button
                                type="button"
                                className={cx(
                                  'admin-action',
                                  k.is_active ? 'admin-action-danger' : 'admin-action-safe',
                                )}
                                onClick={() => void handleToggleBotKey(k)}
                              >
                                {k.is_active ? <PowerOff size={15} /> : <Power size={15} />}
                                {k.is_active ? '停用' : '启用'}
                              </button>
                              <button
                                type="button"
                                className="admin-action admin-action-danger"
                                onClick={() => setConfirm({ kind: 'bot-key-delete', botKey: k })}
                              >
                                <Trash2 size={15} />
                                删除
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </main>
      </div>

      {notifModal && (
        <div
          className="modal-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !notifSaving) closeNotifModal();
          }}
        >
          <div
            className="edit-dialog edit-dialog--notif"
            role="dialog"
            aria-modal="true"
            aria-labelledby="notif-modal-title"
          >
            <div className="edit-dialog-head">
              <h3 id="notif-modal-title">{notifModal.mode === 'edit' ? '编辑通知' : '新建通知'}</h3>
              <p>发布后将对站内游客与登录用户展示。</p>
            </div>
            <form
              className="admin-notif-form"
              onSubmit={(event) => {
                event.preventDefault();
                void submitNotif();
              }}
            >
              <div className="field">
                <label htmlFor="notif-title">标题</label>
                <input
                  id="notif-title"
                  className="text-input"
                  value={notifForm.title}
                  onChange={(event) => setNotifForm((f) => ({ ...f, title: event.target.value }))}
                  maxLength={80}
                  placeholder="请输入通知标题"
                  required
                />
                <span className="field-hint">{notifForm.title.trim().length} / 80</span>
              </div>

              <div className="field">
                <label>生效时间段</label>
                <div className="notif-time-row">
                  <div className="notif-time-input">
                    <label htmlFor="notif-start">开启时间</label>
                    <div className="notif-time-input-wrap">
                      <input
                        id="notif-start"
                        type="datetime-local"
                        value={notifForm.start_at}
                        onChange={(event) =>
                          setNotifForm((f) => ({ ...f, start_at: event.target.value }))
                        }
                      />
                      {notifForm.start_at && (
                        <button
                          type="button"
                          className="notif-time-clear"
                          aria-label="清空开启时间"
                          onClick={() => setNotifForm((f) => ({ ...f, start_at: '' }))}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                    <span className="field-hint notif-time-hint">留空 = 立即生效</span>
                  </div>
                  <div className="notif-time-input">
                    <label htmlFor="notif-end">结束时间</label>
                    <div className="notif-time-input-wrap">
                      <input
                        id="notif-end"
                        type="datetime-local"
                        value={notifForm.end_at}
                        onChange={(event) =>
                          setNotifForm((f) => ({ ...f, end_at: event.target.value }))
                        }
                      />
                      {notifForm.end_at && (
                        <button
                          type="button"
                          className="notif-time-clear"
                          aria-label="清空结束时间"
                          onClick={() => setNotifForm((f) => ({ ...f, end_at: '' }))}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                    <span className="field-hint notif-time-hint">留空 = 不自动结束</span>
                  </div>
                </div>
              </div>

              <div className="field">
                <div className="notif-md-head">
                  <label htmlFor="notif-content">正文（Markdown）</label>
                  <div className="notif-md-tabs" role="tablist">
                    <button
                      type="button"
                      className={cx('notif-md-tab', notifPreviewTab === 'edit' && 'active')}
                      onClick={() => setNotifPreviewTab('edit')}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className={cx('notif-md-tab', notifPreviewTab === 'preview' && 'active')}
                      onClick={() => setNotifPreviewTab('preview')}
                    >
                      预览
                    </button>
                  </div>
                </div>

                <div className="notif-md-editor">
                  <div
                    className={cx(
                      'notif-md-pane notif-md-pane--edit',
                      notifPreviewTab === 'edit' && 'is-active',
                    )}
                  >
                    <div className="notif-md-toolbar">
                      {notifToolbar.map((item) => (
                        <button
                          key={item.title}
                          type="button"
                          className="notif-md-tool-btn"
                          title={item.title}
                          aria-label={item.title}
                          onClick={item.action}
                        >
                          <item.icon size={15} />
                        </button>
                      ))}
                    </div>
                    <textarea
                      id="notif-content"
                      ref={contentTextareaRef}
                      className="text-input notif-md-textarea"
                      rows={8}
                      value={notifForm.content}
                      onChange={(event) =>
                        setNotifForm((f) => ({ ...f, content: event.target.value }))
                      }
                      maxLength={2000}
                      placeholder="支持标题、加粗、斜体、引用、列表、代码、链接、图片等 Markdown 语法"
                      required
                    />
                  </div>
                  <div
                    className={cx(
                      'notif-md-pane notif-md-pane--preview',
                      notifPreviewTab === 'preview' && 'is-active',
                    )}
                  >
                    <div className="notif-md-preview">
                      {notifForm.content.trim() ? (
                        <MarkdownView content={notifForm.content} className="notif-markdown" />
                      ) : (
                        <span className="notif-md-preview-empty">预览将在这里显示</span>
                      )}
                    </div>
                  </div>
                </div>
                <span className="field-hint">{notifForm.content.trim().length} / 2000</span>
              </div>

              <div className="field">
                <div className="notif-images-head">
                  <label>配图（最多 {MAX_NOTIF_IMAGES} 张）</label>
                  <span className="notif-images-count">
                    {notifImages.length} / {MAX_NOTIF_IMAGES}
                  </span>
                </div>
                {notifConfigError && (
                  <div className="notif-images-config-error" role="alert">
                    {notifConfigError}
                  </div>
                )}
                {!notifUploadConfig?.enabled && !notifConfigError && (
                  <div className="notif-images-config-error" role="alert">
                    图片上传服务尚未配置，暂时无法上传图片
                  </div>
                )}
                <div className="notif-images-grid-upload">
                  {notifImages.map((img) => (
                    <div key={img.key} className="notif-image-upload-item">
                      <img
                        src={img.url}
                        alt={img.original_name || '通知图片'}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                      {img.uploading && (
                        <div className="notif-image-progress">
                          <span>{img.progress ?? 0}%</span>
                        </div>
                      )}
                      {img.error && <div className="notif-image-error-bar">{img.error}</div>}
                      <button
                        type="button"
                        className="notif-image-remove"
                        aria-label="删除图片"
                        onClick={() => removeNotifImage(img.key)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="notif-image-add"
                    disabled={!notifUploadConfig?.enabled || notifImages.length >= MAX_NOTIF_IMAGES}
                    onClick={() => notifFileInputRef.current?.click()}
                  >
                    <Plus size={18} />
                    添加图片
                  </button>
                </div>
                <input
                  ref={notifFileInputRef}
                  type="file"
                  accept={NOTIF_IMAGE_ACCEPT}
                  multiple
                  hidden
                  onChange={(event) => void handleNotifFiles(event.target.files)}
                />
              </div>

              <div className="notif-meta-row">
                <div className="field">
                  <label htmlFor="notif-level">级别</label>
                  <select
                    id="notif-level"
                    className="admin-select"
                    value={notifForm.level}
                    onChange={(event) =>
                      setNotifForm((f) => ({ ...f, level: event.target.value as NotificationLevel }))
                    }
                  >
                    {NOTIF_LEVEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field switch-row">
                  <label htmlFor="notif-active">启用通知</label>
                  <span className="switch">
                    <input
                      id="notif-active"
                      type="checkbox"
                      checked={notifForm.is_active}
                      onChange={(event) =>
                        setNotifForm((f) => ({ ...f, is_active: event.target.checked }))
                      }
                    />
                    <span className="switch-track" aria-hidden="true" />
                  </span>
                </div>
              </div>

              {notifFormError && (
                <div className="form-error" role="alert">
                  {notifFormError}
                </div>
              )}

              <div className="edit-actions">
                <button type="button" className="btn btn-soft" onClick={closeNotifModal} disabled={notifSaving}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary" disabled={notifSaving}>
                  {notifSaving ? '保存中…' : notifModal.mode === 'edit' ? '保存修改' : '发布通知'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {botKeyModalOpen && (
        <div
          className="modal-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !botKeySaving) closeBotKeyModal();
          }}
        >
          <div
            className="edit-dialog edit-dialog--bot-key"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bot-key-modal-title"
          >
            <div className="edit-dialog-head">
              <h3 id="bot-key-modal-title">新建机器人秘钥</h3>
              <p>创建后完整秘钥只展示一次，请立即复制并保存到机器人配置中。</p>
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submitBotKey();
              }}
            >
              <div className="field">
                <label htmlFor="bot-key-name">备注名称</label>
                <input
                  id="bot-key-name"
                  className="text-input"
                  value={botKeyName}
                  onChange={(event) => setBotKeyName(event.target.value)}
                  maxLength={30}
                  placeholder="例如：舆情机器人"
                  autoFocus
                  required
                />
                <span className="field-hint">
                  {botKeyName.trim().length} / 30 · 仅用于管理端识别，不影响前台展示
                </span>
              </div>
              {botKeyError && (
                <div className="form-error" role="alert">
                  {botKeyError}
                </div>
              )}
              <div className="edit-actions">
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={closeBotKeyModal}
                  disabled={botKeySaving}
                >
                  取消
                </button>
                <button type="submit" className="btn btn-primary" disabled={botKeySaving}>
                  {botKeySaving ? '生成中…' : '生成秘钥'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {createdBotKey && (
        <div className="modal-overlay" role="presentation">
          <div
            className="edit-dialog edit-dialog--bot-key"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bot-key-created-title"
          >
            <div className="edit-dialog-head">
              <h3 id="bot-key-created-title">机器人秘钥已生成</h3>
              <p>完整秘钥只显示这一次，关闭后无法再次查看，请现在复制保存。</p>
            </div>
            <div className="bot-key-created">
              <div className="bot-key-created-name">{createdBotKey.name}</div>
              <div className="bot-key-value-row">
                <code className="bot-key-value">{createdBotKey.key}</code>
                <button
                  type="button"
                  className="btn btn-soft btn-small"
                  onClick={() => void copyCreatedBotKey()}
                >
                  <Copy size={14} />
                  复制秘钥
                </button>
              </div>
              <div className="bot-key-curl">
                <div className="bot-key-curl-label">调用示例</div>
                <pre>{`curl -X POST https://你的瓜田域名/api/bot/posts \\
  -H "X-Bot-Key: ${createdBotKey.key}" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"标题至少四个字","content":"正文至少二十个字的新闻摘要内容用于发布到瓜田","category":"circle"}'`}</pre>
              </div>
            </div>
            <div className="edit-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setCreatedBotKey(null)}
              >
                我已保存，关闭
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirmMeta?.title ?? ''}
        description={confirmMeta?.description ?? ''}
        confirmText={confirmMeta?.confirmText ?? '确认'}
        loading={confirmBusy}
        onConfirm={handleConfirm}
        onCancel={() => {
          if (!confirmBusy) setConfirm(null);
        }}
      />
    </div>
  );
}

function AvatarName({ username, color }: { username: string; color: string }) {
  return (
    <span className="admin-avatar" style={{ backgroundColor: color || '#1F6D52' }} aria-hidden="true">
      {username.slice(0, 1).toUpperCase()}
    </span>
  );
}

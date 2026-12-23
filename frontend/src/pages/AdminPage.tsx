import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Ban,
  Bell,
  Bot,
  FileText,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { Brand } from '../components/Brand';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageLoader } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  AdminComment,
  AdminList,
  AdminNotification,
  AdminPost,
  AdminStats,
  AdminUser,
  NotificationLevel,
} from '../types';
import { cx, excerptOf, formatCount, formatDate, formatRelativeTime, getErrorMessage } from '../utils';

type AdminTab = 'overview' | 'users' | 'posts' | 'comments' | 'notifications';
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
  | { kind: 'notification-delete'; notification: AdminNotification };

interface NotifFormState {
  title: string;
  content: string;
  level: NotificationLevel;
  is_active: boolean;
}

const POST_PAGE_SIZE = 10;
const USER_PAGE_SIZE = 20;
const COMMENT_PAGE_SIZE = 20;
const NOTIF_PAGE_SIZE = 10;

const NOTIF_LEVEL_OPTIONS: { value: NotificationLevel; label: string }[] = [
  { value: 'info', label: '通知' },
  { value: 'success', label: '喜报' },
  { value: 'warning', label: '重要提醒' },
];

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
  });
  const [notifFormError, setNotifFormError] = useState('');
  const [notifSaving, setNotifSaving] = useState(false);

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

  const handleLogout = async () => {
    try {
      await logout();
      toast('已退出管理端', 'info');
      navigate('/');
    } catch {
      toast('退出登录失败，请再试一次', 'error');
    }
  };

  const openCreateNotif = () => {
    setNotifForm({ title: '', content: '', level: 'info', is_active: true });
    setNotifFormError('');
    setNotifModal({ mode: 'create' });
  };

  const openEditNotif = (notification: AdminNotification) => {
    setNotifForm({
      title: notification.title,
      content: notification.content,
      level: notification.level,
      is_active: notification.is_active,
    });
    setNotifFormError('');
    setNotifModal({ mode: 'edit', notification });
  };

  const closeNotifModal = () => {
    if (notifSaving) return;
    setNotifModal(null);
    setNotifFormError('');
  };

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
    setNotifSaving(true);
    try {
      const payload = { title, content, level: notifForm.level, is_active: notifForm.is_active };
      if (notifModal?.mode === 'edit') {
        await api.admin.updateNotification(notifModal.notification.id, payload);
        toast('通知已更新');
      } else {
        await api.admin.createNotification(payload);
        toast('通知已发布');
      }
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
    }
  }, [confirm]);

  const tabs: { key: AdminTab; label: string; icon: typeof Users }[] = [
    { key: 'overview', label: '概览', icon: LayoutDashboard },
    { key: 'users', label: '用户管理', icon: Users },
    { key: 'posts', label: '帖子管理', icon: FileText },
    { key: 'comments', label: '评论管理', icon: MessageSquare },
    { key: 'notifications', label: '通知管理', icon: Bell },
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
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>标题</th>
                      <th>级别</th>
                      <th>状态</th>
                      <th>已读人数</th>
                      <th>更新时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {notificationsLoading ? (
                      <tr>
                        <td colSpan={6} className="admin-table-empty">加载中…</td>
                      </tr>
                    ) : !notifications || notifications.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="admin-table-empty">暂无匹配的通知</td>
                      </tr>
                    ) : (
                      notifications.items.map((n) => (
                        <tr key={n.id} className={cx(!n.is_active && 'row-deleted')}>
                          <td>
                            <span className="admin-cell-title">{n.title}</span>
                            {n.content && (
                              <span className="admin-cell-excerpt">{excerptOf(n.content, 60)}</span>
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
                          <td>
                            {n.is_active ? (
                              <span className="badge-active">启用中</span>
                            ) : (
                              <span className="badge-inactive">已停用</span>
                            )}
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
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {renderPager(notifications, notifPage, setNotifPage, notificationsLoading)}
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
          <div className="edit-dialog" role="dialog" aria-modal="true" aria-labelledby="notif-modal-title">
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
                <label htmlFor="notif-content">正文</label>
                <textarea
                  id="notif-content"
                  className="text-input"
                  rows={5}
                  value={notifForm.content}
                  onChange={(event) => setNotifForm((f) => ({ ...f, content: event.target.value }))}
                  maxLength={2000}
                  placeholder="请输入通知正文"
                  required
                />
                <span className="field-hint">{notifForm.content.trim().length} / 2000</span>
              </div>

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

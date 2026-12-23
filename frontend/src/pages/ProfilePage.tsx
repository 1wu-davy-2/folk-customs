import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Bookmark,
  CalendarDays,
  Pencil,
  Phone,
  RefreshCw,
  UserPlus,
  UserRoundCheck,
} from 'lucide-react';
import { ApiError, api } from '../api';
import { Avatar } from '../components/Brand';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PostCard } from '../components/PostCard';
import { EmptyState, FeedSkeleton, PageLoader } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Post, Profile } from '../types';
import {
  AVATAR_COLORS,
  cx,
  formatCount,
  formatDate,
  getErrorMessage,
} from '../utils';

export function ProfilePage() {
  const { id } = useParams();
  const isMeRoute = !id;
  const { user: authUser, updateUser } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const profileId = id ? Number(id) : authUser?.id;
  const tab = isMeRoute && searchParams.get('tab') === 'bookmarks' ? 'bookmarks' : 'posts';

  const [profile, setProfile] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [listTotal, setListTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [postsLoading, setPostsLoading] = useState(true);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [busyFollow, setBusyFollow] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editUsername, setEditUsername] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editColor, setEditColor] = useState(AVATAR_COLORS[1]);
  const [editPhone, setEditPhone] = useState('');
  const [editError, setEditError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [postToDelete, setPostToDelete] = useState<Post | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    document.title = '我的瓜田 · 瓜田 GUA TIAN';
    return () => {
      document.title = '瓜田 GUA TIAN · 今天的瓜，趁热吃';
    };
  }, []);

  useEffect(() => {
    if (!profileId || !Number.isFinite(profileId)) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    setNotFound(false);
    api.users
      .profile(profileId)
      .then((res) => {
        if (cancelled) return;
        setProfile(res);
        document.title = `${res.username} 的瓜田 · 瓜田 GUA TIAN`;
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setError(getErrorMessage(err, '瓜友资料没能加载出来'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profileId, authUser?.id, reloadKey]);

  useEffect(() => {
    if (!profileId || !Number.isFinite(profileId)) return;
    let cancelled = false;
    setPostsLoading(true);
    const request =
      tab === 'bookmarks'
        ? api.posts.list({ bookmarked: true, page: 1, page_size: 50 })
        : api.posts.list({ author_id: profileId, page: 1, page_size: 50 });
    request
      .then((res) => {
        if (cancelled) return;
        setPosts(res.items);
        setListTotal(res.total);
      })
      .catch((err) => {
        if (cancelled) return;
        toast(getErrorMessage(err), 'error');
      })
      .finally(() => {
        if (!cancelled) setPostsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profileId, tab, authUser?.id, reloadKey, toast]);

  useEffect(() => {
    if (!editOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !savingProfile) setEditOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [editOpen, savingProfile]);

  const handlePostChange = useCallback((postId: number, patch: Partial<Post>) => {
    setPosts((prev) => prev.map((item) => (item.id === postId ? { ...item, ...patch } : item)));
  }, []);

  const goLogin = () => {
    toast('登录后才能关注瓜友哦', 'info');
    navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
  };

  const handleFollow = async () => {
    if (!profile) return;
    if (!authUser) {
      goLogin();
      return;
    }
    if (busyFollow) return;
    setBusyFollow(true);
    try {
      const res = profile.is_following
        ? await api.users.unfollow(profile.id)
        : await api.users.follow(profile.id);
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              is_following: res.following,
              stats: { ...prev.stats, followers: res.follower_count },
            }
          : prev,
      );
      setPosts((prev) =>
        prev.map((item) =>
          item.author.id === profile.id ? { ...item, following_author: res.following } : item,
        ),
      );
      toast(
        res.following ? `已关注 ${profile.username}` : `已取消关注 ${profile.username}`,
        res.following ? 'success' : 'info',
      );
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setBusyFollow(false);
    }
  };

  const openEdit = () => {
    if (!profile) return;
    setEditUsername(profile.username);
    setEditBio(profile.bio);
    setEditColor(profile.avatar_color);
    setEditPhone(authUser?.phone ?? '');
    setEditError('');
    setEditOpen(true);
  };

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    const name = editUsername.trim();
    if (name.length < 2 || name.length > 20) {
      setEditError('用户名长度需为 2-20 个字符');
      return;
    }
    if (editBio.trim().length > 100) {
      setEditError('个人简介最多 100 个字符');
      return;
    }
    const mobile = editPhone.trim();
    if (mobile && !/^1[3-9]\d{9}$/.test(mobile)) {
      setEditError('请输入有效的 11 位手机号');
      return;
    }
    setSavingProfile(true);
    setEditError('');
    try {
      const res = await api.users.updateMe({
        username: name,
        bio: editBio.trim(),
        avatar_color: editColor,
        ...(mobile && mobile !== (authUser?.phone ?? '') ? { phone: mobile } : {}),
      });
      updateUser(res.user);
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              username: res.user.username,
              bio: res.user.bio,
              avatar_color: res.user.avatar_color,
            }
          : prev,
      );
      setPosts((prev) =>
        prev.map((item) =>
          item.author.id === res.user.id
            ? {
                ...item,
                author: {
                  ...item.author,
                  username: res.user.username,
                  avatar_color: res.user.avatar_color,
                  bio: res.user.bio,
                },
              }
            : item,
        ),
      );
      document.title = `${res.user.username} 的瓜田 · 瓜田 GUA TIAN`;
      setEditOpen(false);
      toast('个人资料已经更新');
    } catch (err) {
      setEditError(getErrorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeletePost = async () => {
    if (!postToDelete) return;
    setDeleting(true);
    try {
      await api.posts.remove(postToDelete.id);
      setPosts((prev) => prev.filter((item) => item.id !== postToDelete.id));
      setListTotal((prev) => Math.max(0, prev - 1));
      setProfile((prev) =>
        prev
          ? { ...prev, stats: { ...prev.stats, posts: Math.max(0, prev.stats.posts - 1) } }
          : prev,
      );
      toast('这颗瓜已经摘掉了');
      setPostToDelete(null);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="profile-page">
        <PageLoader label="正在翻瓜友档案…" />
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="profile-page">
        <EmptyState
          emoji="🚪"
          title="这位瓜友好像已经搬走了"
          description="可能换了个新住处，或者链接里的门牌号写错了。"
          action={
            <Link to="/" className="btn btn-primary">
              回瓜田广场
            </Link>
          }
        />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="profile-page">
        <div className="feed-error">
          <div className="feed-error-emoji">🍉</div>
          <h3>瓜友资料没能加载出来</h3>
          <p>{error || '请稍后再试'}</p>
          <button type="button" className="btn btn-primary" onClick={() => setReloadKey((v) => v + 1)}>
            <RefreshCw size={16} />
            再试一次
          </button>
        </div>
      </div>
    );
  }

  const isOwnProfile = profile.is_me;

  return (
    <div className="profile-page">
      <section className="profile-header-card">
        <div className="profile-cover">
          <span className="profile-cover-kicker">GUA TIAN · 瓜友档案</span>
          <span className="profile-cover-mark" aria-hidden="true">
            🍉
          </span>
          <div className="profile-cover-rings" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        </div>

        <div className="profile-main">
          <Avatar
            name={profile.username}
            color={profile.avatar_color}
            size={92}
            className="profile-avatar"
          />
          <div className="profile-info">
            <div className="profile-name-row">
              <h1>{profile.username}</h1>
              {isOwnProfile && <span className="owner-badge">我的档案</span>}
            </div>
            <p className="profile-bio">{profile.bio || '这位瓜友很低调，还没写简介。'}</p>
            <span className="profile-joined">
              <CalendarDays size={14} />
              {formatDate(profile.created_at)} 搬进瓜田
            </span>
            {isOwnProfile && authUser?.phone && (
              <span className="profile-joined">
                <Phone size={14} />
                {authUser.phone}
              </span>
            )}
          </div>
          <div className="profile-actions">
            {isOwnProfile ? (
              <button type="button" className="btn btn-soft" onClick={openEdit}>
                <Pencil size={16} />
                编辑资料
              </button>
            ) : (
              <button
                type="button"
                className={cx('btn', profile.is_following ? 'btn-soft' : 'btn-primary')}
                onClick={handleFollow}
                disabled={busyFollow}
              >
                {profile.is_following ? <UserRoundCheck size={17} /> : <UserPlus size={17} />}
                {profile.is_following ? '已关注' : '关注 TA'}
              </button>
            )}
          </div>
        </div>

        <div className="profile-stats">
          <div>
            <strong>{formatCount(profile.stats.posts)}</strong>
            <span>发布瓜</span>
          </div>
          <div>
            <strong>{formatCount(profile.stats.likes_received)}</strong>
            <span>获赞</span>
          </div>
          <div>
            <strong>{formatCount(profile.stats.followers)}</strong>
            <span>粉丝</span>
          </div>
          <div>
            <strong>{formatCount(profile.stats.following)}</strong>
            <span>关注</span>
          </div>
        </div>
      </section>

      <div className="profile-tabs">
        <button
          type="button"
          className={cx('profile-tab', tab === 'posts' && 'active')}
          onClick={() => setSearchParams({})}
        >
          {isOwnProfile ? '我的发布' : 'TA 的瓜'}
          <span>{profile.stats.posts}</span>
        </button>
        {isOwnProfile && (
          <button
            type="button"
            className={cx('profile-tab', tab === 'bookmarks' && 'active')}
            onClick={() => setSearchParams({ tab: 'bookmarks' })}
          >
            <Bookmark size={16} />
            我的瓜筐
            {tab === 'bookmarks' && <span>{listTotal}</span>}
          </button>
        )}
      </div>

      {postsLoading ? (
        <FeedSkeleton count={3} />
      ) : posts.length === 0 ? (
        tab === 'bookmarks' ? (
          <EmptyState
            emoji="🧺"
            title="你的瓜筐还是空的"
            description="看到喜欢的瓜，点一下收藏就会出现在这里，随时回来接着吃。"
            action={
              <Link to="/" className="btn btn-primary">
                去广场挑几颗
              </Link>
            }
          />
        ) : isOwnProfile ? (
          <EmptyState
            emoji="🍉"
            title="你还没有切过瓜"
            description="把最近遇到的有趣故事写下来，给瓜田添一颗新瓜吧。"
            action={
              <Link to="/publish" className="btn btn-primary">
                切个新瓜
              </Link>
            }
          />
        ) : (
          <EmptyState
            emoji="🌱"
            title={`${profile.username} 还没发过瓜`}
            description="先关注一下，等 TA 的新瓜出炉。"
            action={
              authUser ? (
                <button
                  type="button"
                  className={cx('btn', profile.is_following ? 'btn-soft' : 'btn-primary')}
                  onClick={handleFollow}
                  disabled={busyFollow}
                >
                  {profile.is_following ? '已关注' : '+ 关注 TA'}
                </button>
              ) : (
                <Link
                  to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}
                  className="btn btn-primary"
                >
                  登录后关注
                </Link>
              )
            }
          />
        )
      ) : (
        <>
          <div className="feed-list profile-feed">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                onPostChange={handlePostChange}
                onRequestDelete={isOwnProfile ? setPostToDelete : undefined}
              />
            ))}
          </div>
          {listTotal > posts.length && (
            <p className="feed-end">先展示最近 {posts.length} 条，更多内容正在排队出炉。</p>
          )}
        </>
      )}

      {editOpen && (
        <div
          className="modal-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingProfile) setEditOpen(false);
          }}
        >
          <div className="edit-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-title">
            <div className="edit-dialog-head">
              <h3 id="edit-title">编辑个人资料</h3>
              <p>换个头像颜色，或者更新一下你的瓜田名片。</p>
            </div>
            <form onSubmit={saveProfile} className="edit-form">
              <div className="edit-avatar-row">
                <Avatar
                  name={editUsername || profile.username}
                  color={editColor}
                  size={68}
                />
                <div className="edit-colors">
                  <span className="edit-label">头像颜色</span>
                  <div className="color-swatches">
                    {AVATAR_COLORS.map((color) => (
                      <button
                        type="button"
                        key={color}
                        className={cx('color-swatch', editColor === color && 'selected')}
                        style={{ backgroundColor: color }}
                        onClick={() => setEditColor(color)}
                        aria-label={`选择头像颜色 ${color}`}
                        aria-pressed={editColor === color}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="field">
                <label htmlFor="edit-username">昵称</label>
                <div className="input-wrap">
                  <input
                    id="edit-username"
                    value={editUsername}
                    onChange={(event) => setEditUsername(event.target.value)}
                    maxLength={20}
                    placeholder="2-20 个字符"
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="edit-phone">手机号</label>
                <div className="input-wrap">
                  <Phone size={17} aria-hidden="true" />
                  <input
                    id="edit-phone"
                    value={editPhone}
                    onChange={(event) => setEditPhone(event.target.value.replace(/\D/g, '').slice(0, 11))}
                    inputMode="tel"
                    maxLength={11}
                    placeholder="11 位手机号"
                  />
                </div>
              </div>

              <div className="field">
                <div className="form-label-row">
                  <label htmlFor="edit-bio">个人简介</label>
                  <span>{editBio.length}/100</span>
                </div>
                <textarea
                  id="edit-bio"
                  className="text-input"
                  value={editBio}
                  onChange={(event) => setEditBio(event.target.value)}
                  rows={3}
                  maxLength={100}
                  placeholder="用一句话介绍自己，比如：住在瓜田里的夜班编辑。"
                />
              </div>

              {editError && (
                <div className="form-error" role="alert">
                  {editError}
                </div>
              )}

              <div className="edit-actions">
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => setEditOpen(false)}
                  disabled={savingProfile}
                >
                  取消
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                  {savingProfile ? '保存中…' : '保存资料'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(postToDelete)}
        title="确定要摘掉这颗瓜吗？"
        description={
          postToDelete
            ? `「${postToDelete.title}」删除后将不再对其他瓜友展示，管理员仍可在管理端查看或恢复。`
            : ''
        }
        confirmText="确认删除"
        loading={deleting}
        onConfirm={handleDeletePost}
        onCancel={() => {
          if (!deleting) setPostToDelete(null);
        }}
      />
    </div>
  );
}
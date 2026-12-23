import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Bot,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Heart,
  Lock,
  MessageCircle,
  RefreshCw,
  Reply,
  Share2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { ApiError, api } from '../api';
import { getFeedNavList, setFeedNavList } from '../navigationState';
import { Avatar } from '../components/Brand';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RichContent } from '../components/RichContent';
import { EmptyState, PageLoader } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { plainContentLength } from '../richContent';
import type { Author, CommentItem, Post } from '../types';
import {
  copyText,
  cx,
  formatCount,
  formatDate,
  formatRelativeTime,
  getErrorMessage,
} from '../utils';

export function PostDetailPage() {
  const { id } = useParams();
  const postId = Number(id);
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();

  const [post, setPost] = useState<Post | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentTotal, setCommentTotal] = useState(0);
  const [related, setRelated] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [commentText, setCommentText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [replyTarget, setReplyTarget] = useState<{ id: number; username: string } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [confirmDeletePost, setConfirmDeletePost] = useState(false);
  const [commentToDelete, setCommentToDelete] = useState<CommentItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [navIds, setNavIds] = useState<number[]>(() => getFeedNavList());

  // 兜底：缓存列表缺失或不包含当前帖子（直接打开详情 / 从热榜推荐进入）时，拉一次最新列表
  useEffect(() => {
    if (!Number.isFinite(postId)) return;
    const cachedList = getFeedNavList();
    if (cachedList.length > 0 && cachedList.includes(postId)) return;
    let cancelled = false;
    api.posts
      .list({ sort: 'latest', page: 1, page_size: 50 })
      .then((res) => {
        if (cancelled) return;
        const ids = res.items.map((item) => item.id);
        setFeedNavList(ids);
        setNavIds(ids);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [postId]);

  useEffect(() => {
    if (authLoading) return;
    if (!Number.isFinite(postId)) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    setNotFound(false);
    setPost(null);
    setReplyTarget(null);

    api.posts
      .get(postId)
      .then((res) => {
        if (cancelled) return;
        setPost(res.post);
        document.title = `${res.post.title} · 瓜田 GUA TIAN`;
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setError(getErrorMessage(err, '这颗瓜没能加载出来'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    api.posts
      .list({ sort: 'hot', page: 1, page_size: 7 })
      .then((res) => {
        if (!cancelled) setRelated(res.items.filter((item) => item.id !== postId).slice(0, 4));
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [postId, reloadKey, user?.id, authLoading]);

  useEffect(() => {
    return () => {
      document.title = '瓜田 GUA TIAN · 今天的瓜，趁热吃';
    };
  }, []);

  const refreshComments = useCallback(async () => {
    if (!user) return;
    const res = await api.comments.list(postId);
    setComments(res.items);
    setCommentTotal(res.total);
    setPost((prev) => (prev ? { ...prev, comment_count: res.total } : prev));
  }, [postId, user]);

  useEffect(() => {
    if (authLoading || !Number.isFinite(postId) || !user) return;
    let cancelled = false;
    api.comments
      .list(postId)
      .then((res) => {
        if (cancelled) return;
        setComments(res.items);
        setCommentTotal(res.total);
        setPost((prev) => (prev ? { ...prev, comment_count: res.total } : prev));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [postId, user?.id, authLoading]);

  const goLogin = () => {
    toast('登录后才能吃瓜互动哦', 'info');
    navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
  };

  const patchPost = (patch: Partial<Post>) => {
    setPost((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const isBotAuthor = (author: Author) => author.is_bot || author.id < 0;

  const renderCommentAuthor = (author: Author) => {
    const bot = isBotAuthor(author);
    const inner = (
      <>
        {author.username}
        {bot && (
          <em className="badge-bot">
            <Bot size={12} />
            机器人
          </em>
        )}
      </>
    );
    return bot ? (
      <span className="comment-author">{inner}</span>
    ) : (
      <Link to={`/u/${author.id}`} className="comment-author">
        {inner}
      </Link>
    );
  };

  const renderCommentAvatar = (author: Author, size: number) => {
    const avatar = <Avatar name={author.username} color={author.avatar_color} size={size} />;
    return isBotAuthor(author) ? (
      <span className="comment-avatar-link">{avatar}</span>
    ) : (
      <Link to={`/u/${author.id}`} className="comment-avatar-link">
        {avatar}
      </Link>
    );
  };

  const handleLike = async () => {
    if (!post) return;
    if (!user) {
      goLogin();
      return;
    }
    if (busyAction) return;
    setBusyAction('like');
    try {
      const res = post.liked ? await api.posts.unlike(post.id) : await api.posts.like(post.id);
      patchPost({ liked: res.liked, like_count: res.like_count });
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBookmark = async () => {
    if (!post) return;
    if (!user) {
      goLogin();
      return;
    }
    if (busyAction) return;
    setBusyAction('bookmark');
    try {
      const res = post.bookmarked
        ? await api.posts.unbookmark(post.id)
        : await api.posts.bookmark(post.id);
      patchPost({ bookmarked: res.bookmarked, bookmark_count: res.bookmark_count });
      toast(res.bookmarked ? '已放进你的瓜筐' : '已从瓜筐取出', res.bookmarked ? 'success' : 'info');
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFollow = async () => {
    if (!post) return;
    if (!user) {
      goLogin();
      return;
    }
    if (busyAction) return;
    setBusyAction('follow');
    try {
      const res = post.following_author
        ? await api.users.unfollow(post.author.id)
        : await api.users.follow(post.author.id);
      patchPost({ following_author: res.following });
      toast(
        res.following ? `已关注 ${post.author.username}` : `已取消关注 ${post.author.username}`,
        res.following ? 'success' : 'info',
      );
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleShare = async () => {
    const ok = await copyText(window.location.href);
    toast(ok ? '链接已复制，快喊瓜友来吃瓜' : '复制失败，请手动复制地址栏链接', ok ? 'success' : 'error');
  };

  const submitComment = async () => {
    if (!user) {
      goLogin();
      return;
    }
    const content = commentText.trim();
    if (!content) {
      toast('先写两句再发吧', 'info');
      return;
    }
    setSubmitting(true);
    try {
      await api.comments.create(postId, { content });
      setCommentText('');
      await refreshComments();
      toast('评论发出去了，坐等瓜友回复');
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openReply = (comment: CommentItem) => {
    if (!user) {
      goLogin();
      return;
    }
    setReplyTarget({ id: comment.id, username: comment.author.username });
    setReplyText('');
  };

  const submitReply = async () => {
    if (!user) {
      goLogin();
      return;
    }
    if (!replyTarget) return;
    const content = replyText.trim();
    if (!content) {
      toast('回复内容不能为空哦', 'info');
      return;
    }
    setSubmittingReply(true);
    try {
      await api.comments.create(postId, { content, parent_id: replyTarget.id });
      setReplyTarget(null);
      setReplyText('');
      await refreshComments();
      toast('回复已发出');
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleDeleteComment = async () => {
    if (!commentToDelete) return;
    setDeleting(true);
    try {
      await api.comments.remove(commentToDelete.id);
      setCommentToDelete(null);
      await refreshComments();
      toast('评论已删除');
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleDeletePost = async () => {
    if (!post) return;
    setDeleting(true);
    try {
      await api.posts.remove(post.id);
      toast('这颗瓜已经摘掉了');
      navigate('/');
    } catch (err) {
      toast(getErrorMessage(err), 'error');
      setDeleting(false);
    }
  };

  const renderReplyBox = (targetId: number) => {
    if (!replyTarget || replyTarget.id !== targetId) return null;
    return (
      <div className="reply-composer">
        <textarea
          autoFocus
          value={replyText}
          onChange={(event) => setReplyText(event.target.value)}
          placeholder={`回复 @${replyTarget.username}…`}
          maxLength={500}
          rows={2}
        />
        <div className="reply-composer-actions">
          <span>{replyText.length}/500</span>
          <div>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => {
                setReplyTarget(null);
                setReplyText('');
              }}
              disabled={submittingReply}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={submitReply}
              disabled={submittingReply}
            >
              {submittingReply ? '发送中…' : '回复'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  if (authLoading || loading) {
    return (
      <div className="detail-page">
        <PageLoader label="正在切开这颗瓜…" />
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="detail-page">
        <div className="detail-missing">
          <EmptyState
            emoji="🍽️"
            title="这颗瓜可能已经被吃完了"
            description="它也许被作者摘掉了，或者链接走错了片场。回广场看看别的瓜吧。"
            action={
              <Link to="/" className="btn btn-primary">
                回瓜田广场
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (error || !post) {
    return (
      <div className="detail-page">
        <div className="detail-missing">
          <div className="feed-error">
            <div className="feed-error-emoji">🍉</div>
            <h3>这颗瓜没能加载出来</h3>
            <p>{error || '请稍后再试'}</p>
            <button type="button" className="btn btn-primary" onClick={() => setReloadKey((v) => v + 1)}>
              <RefreshCw size={16} />
              再试一次
            </button>
          </div>
        </div>
      </div>
    );
  }

  const readMinutes = Math.max(1, Math.ceil(plainContentLength(post.content || '') / 420));
  const nextPath = encodeURIComponent(location.pathname + location.search);
  const loginHref = `/login?next=${nextPath}`;
  const registerHref = `/register?next=${nextPath}`;
  const isLocked = post.locked;
  const isTakedown = post.is_takedown && !post.is_deleted;
  const authorIsBot = isBotAuthor(post.author);
  const interactionsDisabled = post.is_deleted || isTakedown;

  const navIndex = navIds.indexOf(postId);
  const prevId = navIndex > 0 ? navIds[navIndex - 1] : null;
  const nextId =
    navIndex >= 0 && navIndex < navIds.length - 1 ? navIds[navIndex + 1] : null;

  const goPrev = () => {
    if (prevId != null) navigate(`/post/${prevId}`);
  };
  const goNext = () => {
    if (nextId != null) navigate(`/post/${nextId}`);
  };

  return (
    <div className="detail-page">
      <div className="detail-grid">
        <main className="article-column">
          <button type="button" className="back-link" onClick={() => navigate(-1)}>
            <ArrowLeft size={16} />
            返回上一页
          </button>

          <article className="article-card">
            <header className="article-head">
              <div className="article-head-top">
                <Link
                  to={`/?category=${post.category}`}
                  className="category-pill category-pill-lg"
                  style={{ backgroundColor: `${post.category_color}18`, color: post.category_color }}
                >
                  <span>{post.category_emoji}</span>
                  {post.category_label}
                </Link>
                {post.is_owner && <span className="owner-badge">这是你的瓜</span>}
                {isTakedown && (
                  <span className="badge-takedown">
                    <ShieldAlert size={13} />
                    已下架
                  </span>
                )}
                {post.is_deleted && (
                  <span className="badge-deleted">
                    <Trash2 size={13} />
                    已删除
                  </span>
                )}
              </div>

              {isTakedown && (
                <div className="deleted-banner deleted-banner--takedown">
                  <ShieldAlert size={16} aria-hidden="true" />
                  <span>这颗瓜已被违规下架，仅管理员可见；以下互动与评论入口已关闭。</span>
                </div>
              )}

              {post.is_deleted && (
                <div className="deleted-banner">
                  <Trash2 size={16} aria-hidden="true" />
                  <span>这颗瓜已被删除，仅管理员可见；以下互动与评论入口已关闭。</span>
                </div>
              )}

              <h1 className="article-title">{post.title}</h1>

              <div className="article-author-row">
                {authorIsBot ? (
                  <span className="author-line">
                    <Avatar name={post.author.username} color={post.author.avatar_color} size={44} />
                    <span className="author-meta">
                      <span className="author-name">
                        {post.author.username}
                        <em className="badge-bot">
                          <Bot size={12} />
                          机器人
                        </em>
                      </span>
                      <span className="author-sub">{post.author.bio || '这位瓜友很低调，还没写简介。'}</span>
                    </span>
                  </span>
                ) : (
                  <Link to={`/u/${post.author.id}`} className="author-line">
                    <Avatar name={post.author.username} color={post.author.avatar_color} size={44} />
                    <span className="author-meta">
                      <span className="author-name">{post.author.username}</span>
                      <span className="author-sub">{post.author.bio || '这位瓜友很低调，还没写简介。'}</span>
                    </span>
                  </Link>
                )}
                {!post.is_owner && !authorIsBot && (
                  <button
                    type="button"
                    className={cx('btn btn-small', post.following_author ? 'btn-soft' : 'btn-primary')}
                    onClick={handleFollow}
                    disabled={busyAction === 'follow' || interactionsDisabled}
                  >
                    {post.following_author ? '已关注' : '+ 关注 TA'}
                  </button>
                )}
              </div>

              <div className="article-meta-stats">
                <span>
                  <Clock size={15} />
                  {formatDate(post.created_at)} · {formatRelativeTime(post.created_at)}
                </span>
                <span>
                  <Eye size={15} />
                  {formatCount(post.view_count)} 次围观
                </span>
                <span>
                  <BookOpen size={15} />
                  约 {readMinutes} 分钟读完
                </span>
              </div>
            </header>

            <div className="article-divider" aria-hidden="true">
              <span>·</span>
              <span>·</span>
              <span>·</span>
            </div>

            {isLocked ? (
              <div className="article-content article-content--locked">{post.content}</div>
            ) : (
              <RichContent
                content={post.content || ''}
                media={post.media || []}
                variant="detail"
              />
            )}

            {isLocked && (
              <div className="locked-gate">
                <span className="locked-gate-icon">
                  <Lock size={20} aria-hidden="true" />
                </span>
                <h3 className="locked-gate-title">登录后查看完整内容</h3>
                <p className="locked-gate-desc">登录 / 注册后可查看完整正文、图片视频与全部评论。</p>
                <div className="locked-gate-actions">
                  <Link to={loginHref} className="btn btn-primary btn-small">
                    去登录
                  </Link>
                  <Link to={registerHref} className="btn btn-soft btn-small">
                    注册新账号
                  </Link>
                </div>
              </div>
            )}

            {post.tags.length > 0 && (
              <div className="tag-row article-tags">
                {post.tags.map((tag) => (
                  <Link key={tag} to={`/?q=${encodeURIComponent(tag)}`} className="tag-chip">
                    #{tag}
                  </Link>
                ))}
              </div>
            )}

            <div className="article-actions">
              <button
                type="button"
                className={cx('article-action article-action-like', post.liked && 'active')}
                onClick={handleLike}
                disabled={busyAction === 'like' || interactionsDisabled}
              >
                <Heart size={19} fill={post.liked ? 'currentColor' : 'none'} />
                <span>
                  {post.liked ? '已赞同' : '赞同这颗瓜'} · {formatCount(post.like_count)}
                </span>
              </button>
              <button
                type="button"
                className={cx('article-action', post.bookmarked && 'active')}
                onClick={handleBookmark}
                disabled={busyAction === 'bookmark' || interactionsDisabled}
              >
                <Bookmark size={18} fill={post.bookmarked ? 'currentColor' : 'none'} />
                <span>{post.bookmarked ? '已在瓜筐' : '放进瓜筐'}</span>
              </button>
              <button type="button" className="article-action" onClick={handleShare}>
                <Share2 size={18} />
                <span>复制链接</span>
              </button>
              {post.is_owner && (
                <button
                  type="button"
                  className="article-action article-action-danger"
                  onClick={() => setConfirmDeletePost(true)}
                >
                  <Trash2 size={18} />
                  <span>删除</span>
                </button>
              )}
            </div>

            {navIds.length > 1 && navIndex >= 0 && (
              <nav className="detail-nav" aria-label="切换瓜">
                <button
                  type="button"
                  className="detail-nav-btn"
                  disabled={prevId == null}
                  onClick={goPrev}
                >
                  <ChevronLeft size={16} /> 上一个
                </button>
                <span className="detail-nav-pos">
                  {navIndex + 1} / {navIds.length}
                </span>
                <button
                  type="button"
                  className="detail-nav-btn detail-nav-btn--next"
                  disabled={nextId == null}
                  onClick={goNext}
                >
                  下一个 <ChevronRight size={16} />
                </button>
              </nav>
            )}
          </article>

          <section className="comments-section" id="comments">
            <div className="comments-head">
              <div>
                <h2>
                  瓜友评论 <span>{commentTotal}</span>
                </h2>
                <p>理性吃瓜，友善发言。好评论比瓜还甜。</p>
              </div>
              <MessageCircle size={22} aria-hidden="true" />
            </div>

            {post.is_deleted ? (
              <div className="comment-disabled-notice">
                <Trash2 size={16} aria-hidden="true" />
                <span>这颗瓜已被删除，评论与回复入口已关闭。</span>
              </div>
            ) : isTakedown ? (
              <div className="comment-disabled-notice">
                <ShieldAlert size={16} aria-hidden="true" />
                <span>这颗瓜已被违规下架，评论与回复入口已关闭。</span>
              </div>
            ) : !user ? (
              <div className="locked-gate comment-locked-gate">
                <span className="locked-gate-icon">
                  <Lock size={18} aria-hidden="true" />
                </span>
                <h3 className="locked-gate-title">登录后查看全部评论并参与讨论</h3>
                <p className="locked-gate-desc">登录 / 注册后即可留言、回复与围观瓜友的看法。</p>
                <div className="locked-gate-actions">
                  <Link to={loginHref} className="btn btn-primary btn-small">
                    去登录
                  </Link>
                  <Link to={registerHref} className="btn btn-soft btn-small">
                    注册新账号
                  </Link>
                </div>
              </div>
            ) : (
              <div className="comment-composer">
                <Avatar name={user.username} color={user.avatar_color} size={40} />
                <div className="comment-composer-main">
                  <textarea
                    value={commentText}
                    onChange={(event) => setCommentText(event.target.value)}
                    placeholder="说点什么，给这颗瓜添点味道…"
                    maxLength={500}
                    rows={3}
                  />
                  <div className="composer-foot">
                    <span>{commentText.length}/500</span>
                    <button
                      type="button"
                      className="btn btn-primary btn-small"
                      onClick={submitComment}
                      disabled={submitting}
                    >
                      {submitting ? '发送中…' : '发出评论'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {user && !post.is_deleted && !isTakedown && (
              comments.length === 0 ? (
                <EmptyState
                  emoji="🪑"
                  title="还没有人嗑这颗瓜"
                  description="来坐第一排，说两句吧。"
                />
              ) : (
                <div className="comment-list">
                {comments.map((comment) => (
                  <div className="comment-thread" key={comment.id}>
                    <div className="comment-item">
                      {renderCommentAvatar(comment.author, 38)}
                      <div className="comment-body">
                        <div className="comment-head">
                          {renderCommentAuthor(comment.author)}
                          {comment.is_post_author && <em className="badge-author">楼主</em>}
                          {comment.is_deleted && (
                            <em className="badge-deleted comment-badge-deleted">已删除</em>
                          )}
                          <span className="comment-time">{formatRelativeTime(comment.created_at)}</span>
                        </div>
                        <p className={cx('comment-content', comment.is_deleted && 'comment-content--deleted')}>
                          {comment.content}
                        </p>
                        {!comment.is_deleted && (
                          <div className="comment-actions">
                            <button type="button" onClick={() => openReply(comment)}>
                              <Reply size={13} />
                              回复
                            </button>
                            {comment.can_delete && (
                              <button
                                type="button"
                                className="comment-delete"
                                onClick={() => setCommentToDelete(comment)}
                              >
                                <Trash2 size={13} />
                                删除
                              </button>
                            )}
                          </div>
                        )}
                        {renderReplyBox(comment.id)}
                      </div>
                    </div>

                    {comment.replies && comment.replies.length > 0 && (
                      <div className="comment-replies">
                        {comment.replies.map((reply) => (
                          <div className="comment-item reply-item" key={reply.id}>
                            {renderCommentAvatar(reply.author, 32)}
                            <div className="comment-body">
                              <div className="comment-head">
                                {renderCommentAuthor(reply.author)}
                                {reply.is_post_author && <em className="badge-author">楼主</em>}
                                {reply.is_deleted && (
                                  <em className="badge-deleted comment-badge-deleted">已删除</em>
                                )}
                                {reply.reply_to_username && (
                                  <span className="reply-to">回复 @{reply.reply_to_username}</span>
                                )}
                                <span className="comment-time">{formatRelativeTime(reply.created_at)}</span>
                              </div>
                              <p className={cx('comment-content', reply.is_deleted && 'comment-content--deleted')}>
                                {reply.content}
                              </p>
                              {!reply.is_deleted && (
                                <div className="comment-actions">
                                  <button type="button" onClick={() => openReply(reply)}>
                                    <Reply size={13} />
                                    回复
                                  </button>
                                  {reply.can_delete && (
                                    <button
                                      type="button"
                                      className="comment-delete"
                                      onClick={() => setCommentToDelete(reply)}
                                    >
                                      <Trash2 size={13} />
                                      删除
                                    </button>
                                  )}
                                </div>
                              )}
                              {renderReplyBox(reply.id)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </section>
        </main>

        <aside className="detail-rail">
          <div className="rail-sticky">
            <section className="rail-card author-card">
              <span className="rail-label">这颗瓜的作者</span>
              <div className="author-card-head">
                <Avatar name={post.author.username} color={post.author.avatar_color} size={56} />
                <div>
                  <strong>
                    {post.author.username}
                    {authorIsBot && (
                      <em className="badge-bot">
                        <Bot size={12} />
                        机器人
                      </em>
                    )}
                  </strong>
                  <p>{post.author.bio || '这位瓜友很低调，还没写简介。'}</p>
                </div>
              </div>
              {post.is_owner ? (
                <Link to="/me" className="btn btn-soft btn-small btn-block">
                  去我的瓜田
                </Link>
              ) : (
                !authorIsBot && (
                  <button
                    type="button"
                    className={cx('btn btn-small btn-block', post.following_author ? 'btn-soft' : 'btn-primary')}
                    onClick={handleFollow}
                    disabled={busyAction === 'follow' || interactionsDisabled}
                  >
                    {post.following_author ? '已关注' : '+ 关注这位瓜友'}
                  </button>
                )
              )}
            </section>

            {related.length > 0 && (
              <section className="rail-card">
                <div className="rail-card-head">
                  <h3>顺手再吃两口</h3>
                </div>
                <div className="related-list">
                  {related.map((item) => (
                    <Link to={`/post/${item.id}`} key={item.id} className="related-item">
                      <span className="related-emoji" aria-hidden="true">
                        {item.category_emoji}
                      </span>
                      <span>
                        <strong>{item.title}</strong>
                        <small>
                          {formatCount(item.like_count)} 赞 · {item.comment_count} 评
                        </small>
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            <section className="rail-card detail-pact">
              <span className="rail-label">吃瓜提醒</span>
              <p>故事里的名字和细节，适合留在故事里。别去现实里找人，也别让好故事变成别人的麻烦。</p>
            </section>
          </div>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmDeletePost}
        title="确定要摘掉这颗瓜吗？"
        description={`「${post.title}」删除后对其他瓜友不可见，管理员仍可在管理端查看或恢复。`}
        confirmText="确认删除"
        loading={deleting}
        onConfirm={handleDeletePost}
        onCancel={() => {
          if (!deleting) setConfirmDeletePost(false);
        }}
      />

      <ConfirmDialog
        open={Boolean(commentToDelete)}
        title="删除这条评论？"
        description={
          commentToDelete?.replies && commentToDelete.replies.length > 0
            ? '这条评论下面的回复也会一起删除，无法恢复。'
            : '删除后无法恢复，确定要这样做吗？'
        }
        confirmText="确认删除"
        loading={deleting}
        onConfirm={handleDeleteComment}
        onCancel={() => {
          if (!deleting) setCommentToDelete(null);
        }}
      />
    </div>
  );
}
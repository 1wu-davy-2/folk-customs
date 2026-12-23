import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bot,
  Bookmark,
  Eye,
  Heart,
  Lock,
  MessageCircle,
  Share2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Post } from '../types';
import {
  copyText,
  cx,
  formatCount,
  formatRelativeTime,
  getErrorMessage,
} from '../utils';
import { Avatar } from './Brand';
import { MediaGrid } from './MediaGrid';

interface PostCardProps {
  post: Post;
  onPostChange?: (id: number, patch: Partial<Post>) => void;
  onRequestDelete?: (post: Post) => void;
}

export function PostCard({ post, onPostChange, onRequestDelete }: PostCardProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [local, setLocal] = useState(post);
  const [busyLike, setBusyLike] = useState(false);
  const [busyBookmark, setBusyBookmark] = useState(false);
  const [busyFollow, setBusyFollow] = useState(false);

  const locked = local.locked;
  const takedown = local.is_takedown && !local.is_deleted;
  const authorIsBot = local.author.is_bot || local.author.id < 0;

  useEffect(() => {
    setLocal(post);
  }, [post]);

  const applyPatch = (patch: Partial<Post>) => {
    setLocal((prev) => ({ ...prev, ...patch }));
    onPostChange?.(post.id, patch);
  };

  const goLogin = () => {
    toast('登录后才能吃瓜互动哦', 'info');
    navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
  };

  const handleLike = async () => {
    if (!user) {
      goLogin();
      return;
    }
    if (busyLike) return;
    setBusyLike(true);
    try {
      const res = local.liked ? await api.posts.unlike(local.id) : await api.posts.like(local.id);
      applyPatch({ liked: res.liked, like_count: res.like_count });
    } catch (error) {
      toast(getErrorMessage(error), 'error');
    } finally {
      setBusyLike(false);
    }
  };

  const handleBookmark = async () => {
    if (!user) {
      goLogin();
      return;
    }
    if (busyBookmark) return;
    setBusyBookmark(true);
    try {
      const res = local.bookmarked
        ? await api.posts.unbookmark(local.id)
        : await api.posts.bookmark(local.id);
      applyPatch({ bookmarked: res.bookmarked, bookmark_count: res.bookmark_count });
      toast(res.bookmarked ? '已放进你的瓜筐' : '已从瓜筐取出', res.bookmarked ? 'success' : 'info');
    } catch (error) {
      toast(getErrorMessage(error), 'error');
    } finally {
      setBusyBookmark(false);
    }
  };

  const handleFollow = async () => {
    if (!user) {
      goLogin();
      return;
    }
    if (busyFollow) return;
    setBusyFollow(true);
    try {
      const res = local.following_author
        ? await api.users.unfollow(local.author.id)
        : await api.users.follow(local.author.id);
      applyPatch({ following_author: res.following });
      toast(res.following ? `已关注 ${local.author.username}` : `已取消关注 ${local.author.username}`, res.following ? 'success' : 'info');
    } catch (error) {
      toast(getErrorMessage(error), 'error');
    } finally {
      setBusyFollow(false);
    }
  };

  const handleShare = async () => {
    const ok = await copyText(`${window.location.origin}/post/${local.id}`);
    toast(ok ? '链接已复制，快喊瓜友来吃瓜' : '复制失败，请手动复制地址栏链接', ok ? 'success' : 'error');
  };

  return (
    <article
      className={cx(
        'post-card',
        local.is_deleted && 'post-card--deleted',
        locked && 'post-card--locked',
      )}
    >
      <header className="post-card-head">
        {authorIsBot ? (
          <span className="author-line">
            <Avatar name={local.author.username} color={local.author.avatar_color} size={40} />
            <span className="author-meta">
              <span className="author-name">
                {local.author.username}
                <em className="badge-bot">
                  <Bot size={12} />
                  机器人
                </em>
                {local.is_owner && <em className="owner-flag">我的瓜</em>}
              </span>
              <span className="author-sub">{formatRelativeTime(local.created_at)}</span>
            </span>
          </span>
        ) : (
          <Link to={`/u/${local.author.id}`} className="author-line">
            <Avatar name={local.author.username} color={local.author.avatar_color} size={40} />
            <span className="author-meta">
              <span className="author-name">
                {local.author.username}
                {local.is_owner && <em className="owner-flag">我的瓜</em>}
              </span>
              <span className="author-sub">{formatRelativeTime(local.created_at)}</span>
            </span>
          </Link>
        )}
        <div className="post-card-head-right">
          <Link
            to={`/?category=${local.category}`}
            className="category-pill"
            style={{ backgroundColor: `${local.category_color}18`, color: local.category_color }}
          >
            <span>{local.category_emoji}</span>
            {local.category_label}
          </Link>
          {takedown && (
            <span className="badge-takedown">
              <ShieldAlert size={13} />
              已下架
            </span>
          )}
          {local.is_deleted && (
            <span className="badge-deleted">
              <Trash2 size={13} />
              已删除
            </span>
          )}
          {!local.is_owner && !authorIsBot && (
            <button
              type="button"
              className={cx('follow-mini', local.following_author && 'following')}
              onClick={handleFollow}
              disabled={busyFollow}
            >
              {local.following_author ? '已关注' : '+ 关注'}
            </button>
          )}
        </div>
      </header>

      <Link to={`/post/${local.id}`} className="post-title-link">
        <h2 className="post-title">{local.title}</h2>
      </Link>
      <Link to={`/post/${local.id}`} className="post-excerpt-link">
        <p className="post-excerpt">{local.excerpt}</p>
      </Link>

      {locked && (
        <Link to={`/post/${local.id}`} className="post-locked-hint">
          <Lock size={13} aria-hidden="true" />
          登录后查看完整内容
        </Link>
      )}

      {!locked && local.media && local.media.length > 0 && (
        <MediaGrid media={local.media} postId={local.id} variant="card" />
      )}

      {local.tags.length > 0 && (
        <div className="tag-row">
          {local.tags.map((tag) => (
            <Link
              key={tag}
              to={`/?q=${encodeURIComponent(tag)}`}
              className="tag-chip"
            >
              #{tag}
            </Link>
          ))}
        </div>
      )}

      <footer className="post-actions">
        <button
          type="button"
          className={cx('action-btn', local.liked && 'liked')}
          onClick={handleLike}
          disabled={busyLike}
          aria-label={local.liked ? '取消赞同' : '赞同这颗瓜'}
        >
          <Heart size={17} fill={local.liked ? 'currentColor' : 'none'} />
          <span>{local.like_count > 0 ? formatCount(local.like_count) : '赞'}</span>
        </button>
        <Link to={`/post/${local.id}#comments`} className="action-btn" aria-label="查看评论">
          <MessageCircle size={17} />
          <span>{local.comment_count > 0 ? formatCount(local.comment_count) : '评论'}</span>
        </Link>
        <button
          type="button"
          className={cx('action-btn', local.bookmarked && 'bookmarked')}
          onClick={handleBookmark}
          disabled={busyBookmark}
          aria-label={local.bookmarked ? '移出瓜筐' : '放进瓜筐'}
        >
          <Bookmark size={17} fill={local.bookmarked ? 'currentColor' : 'none'} />
          <span>{local.bookmark_count > 0 ? formatCount(local.bookmark_count) : '收藏'}</span>
        </button>
        <span className="action-btn action-static" title="围观次数">
          <Eye size={17} />
          <span>{formatCount(local.view_count)}</span>
        </span>
        <button type="button" className="action-btn action-share" onClick={handleShare} aria-label="分享这颗瓜">
          <Share2 size={16} />
          <span>分享</span>
        </button>
        {local.is_owner && onRequestDelete && (
          <button
            type="button"
            className="action-btn action-delete"
            onClick={() => onRequestDelete(local)}
            aria-label="删除这颗瓜"
          >
            <Trash2 size={16} />
            <span>删除</span>
          </button>
        )}
      </footer>
    </article>
  );
}
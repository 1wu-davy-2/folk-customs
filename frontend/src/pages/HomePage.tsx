import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Bookmark,
  Compass,
  Flame,
  Heart,
  MessageCircle,
  PenLine,
  RefreshCw,
  Search,
  UserRound,
  Users,
} from 'lucide-react';
import { api } from '../api';
import {
  feedCacheKey,
  getFeedCache,
  isFeedFresh,
  setFeedCache,
  setFeedNavList,
} from '../navigationState';
import { Avatar } from '../components/Brand';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { HeroArt } from '../components/HeroArt';
import { PostCard } from '../components/PostCard';
import { EmptyState, FeedSkeleton } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Meta, Post, SuggestedUser } from '../types';
import {
  cx,
  formatCount,
  formatRelativeTime,
  getErrorMessage,
} from '../utils';

const PAGE_SIZE = 8;

export function HomePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();

  const rawSort = searchParams.get('sort') || 'latest';
  const sort = ['latest', 'hot', 'following'].includes(rawSort) ? rawSort : 'latest';
  const category = searchParams.get('category') || '';
  const q = (searchParams.get('q') || '').trim();
  const userId = user ? String(user.id) : 'guest';
  const cacheKey = feedCacheKey({ sort, category, q, userId });
  const cached = getFeedCache(cacheKey);

  // 记录当前状态属于哪个缓存键，避免把新分区的空状态写回旧缓存
  const stateKeyRef = useRef<string | null>(cached ? cacheKey : null);

  const [meta, setMeta] = useState<Meta | null>(cached?.meta ?? null);
  const [posts, setPosts] = useState<Post[]>(cached?.posts ?? []);
  const [total, setTotal] = useState(cached?.total ?? 0);
  const [page, setPage] = useState(cached?.page ?? 1);
  const [hasMore, setHasMore] = useState(cached?.hasMore ?? false);
  const [loading, setLoading] = useState(!cached);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState('');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [hotPosts, setHotPosts] = useState<Post[]>(cached?.hotPosts ?? []);
  const [suggestions, setSuggestions] = useState<SuggestedUser[]>(cached?.suggestions ?? []);
  const [followingBusy, setFollowingBusy] = useState<number | null>(null);
  const [postToDelete, setPostToDelete] = useState<Post | null>(null);
  const [deleting, setDeleting] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreRef = useRef(false);
  const activeKeyRef = useRef(cacheKey);
  activeKeyRef.current = cacheKey;

  useEffect(() => {
    let cancelled = false;
    api.meta
      .get()
      .then((res) => {
        if (!cancelled) setMeta(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.posts
      .list({ sort: 'hot', page: 1, page_size: 6 })
      .then((res) => {
        if (!cancelled) setHotPosts(res.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user?.id, reloadKey]);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    api.users
      .suggestions(4)
      .then((res) => {
        if (!cancelled) setSuggestions(res.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user?.id, authLoading, reloadKey]);

  useEffect(() => {
    if (sort === 'following' && !user) {
      stateKeyRef.current = null;
      setPosts([]);
      setTotal(0);
      setHasMore(false);
      setLoading(false);
      setError('');
      return;
    }
    const current = getFeedCache(cacheKey);
    setLoadMoreError('');
    if (current && isFeedFresh(current)) {
      // 命中新缓存：直接复用已有状态，不发请求、不显示骨架屏，保证返回时高度一致
      stateKeyRef.current = cacheKey;
      setPosts(current.posts);
      setTotal(current.total);
      setPage(current.page);
      setHasMore(current.hasMore);
      setHotPosts(current.hotPosts);
      setMeta(current.meta);
      setSuggestions(current.suggestions);
      setLoading(false);
      setError('');
      return;
    }
    let cancelled = false;
    // 缓存过期：后台静默刷新，不清空已有列表（避免高度抖动）；无缓存时才显示骨架屏
    if (!current) setLoading(true);
    setError('');
    // 已加载多页时按已加载数量刷新，避免返回后列表被缩减到第一页导致滚动位置丢失
    const refreshSize = current
      ? Math.max(PAGE_SIZE, Math.min(current.posts.length, 50))
      : PAGE_SIZE;
    api.posts
      .list({
        sort,
        category: category || undefined,
        q: q || undefined,
        page: 1,
        page_size: refreshSize,
      })
      .then((res) => {
        if (cancelled) return;
        stateKeyRef.current = cacheKey;
        setPosts(res.items);
        setTotal(res.total);
        setPage(Math.max(1, Math.ceil(res.items.length / PAGE_SIZE)));
        setHasMore(res.has_more);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(getErrorMessage(err, '瓜田暂时没能加载出来'));
        if (!current) setPosts([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sort, category, q, user?.id, reloadKey, cacheKey]);

  // 状态稳定后同步写回缓存；新分区尚未加载完成时不覆盖旧缓存
  useEffect(() => {
    if (loading || stateKeyRef.current !== cacheKey) return;
    if (posts.length === 0 && hotPosts.length === 0 && !meta) return;
    setFeedCache(cacheKey, {
      posts,
      total,
      page,
      hasMore,
      hotPosts,
      meta,
      suggestions,
      savedAt: Date.now(),
    });
  }, [posts, total, page, hasMore, hotPosts, meta, suggestions, cacheKey, loading]);

  // posts 列表变化（首屏 / 加载更多 / 删除）时同步有序 id 列表，供详情页切换
  useEffect(() => {
    setFeedNavList(posts.map((item) => item.id));
  }, [posts]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    const requestKey = cacheKey;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError('');
    try {
      const res = await api.posts.list({
        sort,
        category: category || undefined,
        q: q || undefined,
        page: page + 1,
        page_size: PAGE_SIZE,
      });
      if (activeKeyRef.current !== requestKey) return;
      setPosts((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...res.items.filter((item) => !seen.has(item.id))];
      });
      setPage(res.page);
      setHasMore(res.has_more);
      setTotal(res.total);
    } catch (err) {
      if (activeKeyRef.current !== requestKey) return;
      const message = getErrorMessage(err, '后面还有瓜，稍后再试试');
      setLoadMoreError(message);
      toast(message, 'error');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cacheKey, hasMore, page, sort, category, q, toast]);

  // 触底自动加载：观察列表底部哨兵，提前 420px 开始加载下一页
  useEffect(() => {
    if (!hasMore || loading || loadingMore || loadMoreError || error) return;
    if (sort === 'following' && !user) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMore();
        }
      },
      { rootMargin: '0px 0px 420px 0px', threshold: 0 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, loadMoreError, error, sort, user, loadMore]);

  const handlePostChange = useCallback((id: number, patch: Partial<Post>) => {
    setPosts((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    setHotPosts((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const chooseCategory = (key: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (key) next.set('category', key);
    else next.delete('category');
    next.delete('sort');
    setSearchParams(next);
  };

  const chooseSort = (mode: 'latest' | 'hot' | 'following') => {
    if (mode === 'following' && !user) {
      toast('登录后才能查看关注动态哦', 'info');
      navigate(`/login?next=${encodeURIComponent('/?sort=following')}`);
      return;
    }
    const next = new URLSearchParams();
    if (mode !== 'latest') next.set('sort', mode);
    setSearchParams(next);
  };

  const handleFollowSuggestion = async (target: SuggestedUser) => {
    if (!user) {
      toast('登录后才能关注瓜友哦', 'info');
      navigate(`/login?next=${encodeURIComponent('/')}`);
      return;
    }
    setFollowingBusy(target.id);
    try {
      await api.users.follow(target.id);
      setSuggestions((prev) => prev.filter((item) => item.id !== target.id));
      setPosts((prev) =>
        prev.map((item) =>
          item.author.id === target.id ? { ...item, following_author: true } : item,
        ),
      );
      setHotPosts((prev) =>
        prev.map((item) =>
          item.author.id === target.id ? { ...item, following_author: true } : item,
        ),
      );
      toast(`已关注 ${target.username}，去首页看看 TA 的瓜吧`);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setFollowingBusy(null);
    }
  };

  const confirmDelete = async () => {
    if (!postToDelete) return;
    setDeleting(true);
    try {
      await api.posts.remove(postToDelete.id);
      setPosts((prev) => prev.filter((item) => item.id !== postToDelete.id));
      setHotPosts((prev) => prev.filter((item) => item.id !== postToDelete.id));
      setTotal((prev) => Math.max(0, prev - 1));
      toast('这颗瓜已经摘掉了');
      setPostToDelete(null);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const activeCategory = meta?.categories.find((item) => item.key === category);
  const featured = hotPosts[0];
  const showHero = !q && !category && sort === 'latest' && Boolean(featured);
  const loginNext = encodeURIComponent(`/me?tab=bookmarks`);

  let heading = '瓜田广场';
  let subtitle = '今天的瓜，趁热吃。看看瓜友们最近都讲了什么。';
  if (q) {
    heading = `搜索「${q}」`;
    subtitle = loading ? '正在瓜田里翻找…' : `找到 ${total} 条相关瓜，慢慢吃。`;
  } else if (activeCategory) {
    heading = `${activeCategory.emoji} ${activeCategory.label}`;
    subtitle = activeCategory.desc;
  } else if (sort === 'hot') {
    heading = '热瓜榜';
    subtitle = '按赞同、评论和新鲜度实时计算，正在沸腾的瓜都在这儿。';
  } else if (sort === 'following') {
    heading = '我关注的瓜友';
    subtitle = '你关注的瓜友最近都讲了什么。';
  }

  const plazaActive = sort === 'latest' && !category && !q;
  const hotActive = sort === 'hot';
  const followingActive = sort === 'following';

  return (
    <div className="page-grid">
      <aside className="left-rail">
        <div className="rail-sticky">
          <nav className="side-section" aria-label="逛瓜田">
            <span className="side-label">逛瓜田</span>
            <button
              type="button"
              className={cx('side-link', plazaActive && 'active')}
              onClick={() => setSearchParams({})}
            >
              <Compass size={17} />
              瓜田广场
            </button>
            <button
              type="button"
              className={cx('side-link', hotActive && 'active')}
              onClick={() => chooseSort('hot')}
            >
              <Flame size={17} />
              热瓜榜
            </button>
            <button
              type="button"
              className={cx('side-link', followingActive && 'active')}
              onClick={() => chooseSort('following')}
            >
              <Users size={17} />
              我关注的
            </button>
          </nav>

          <nav className="side-section" aria-label="按分区浏览">
            <span className="side-label">按分区</span>
            {meta?.categories.map((cat) => (
              <button
                type="button"
                key={cat.key}
                className={cx('side-link', category === cat.key && 'active')}
                onClick={() => chooseCategory(category === cat.key ? null : cat.key)}
              >
                <span className="side-emoji" aria-hidden="true">
                  {cat.emoji}
                </span>
                {cat.label}
                <span
                  className="side-dot"
                  style={{ backgroundColor: cat.color }}
                  aria-hidden="true"
                />
              </button>
            ))}
            {!meta && (
              <>
                <span className="skeleton skeleton-line w-80" />
                <span className="skeleton skeleton-line w-70" />
                <span className="skeleton skeleton-line w-80" />
              </>
            )}
          </nav>

          <nav className="side-section" aria-label="我的瓜田">
            <span className="side-label">我的</span>
            <Link to={user ? '/me' : `/login?next=${encodeURIComponent('/me')}`} className="side-link">
              <UserRound size={17} />
              我的瓜田
            </Link>
            <Link
              to={user ? '/me?tab=bookmarks' : `/login?next=${loginNext}`}
              className="side-link"
            >
              <Bookmark size={17} />
              我的瓜筐
            </Link>
          </nav>

          <div className="side-tip">
            <span className="side-tip-star">✦</span>
            <p>故事可以精彩，记得给真实姓名打个码。</p>
          </div>
        </div>
      </aside>

      <main className="feed-column">
        {showHero && featured && (
          <section className="hero-card">
            <div className="hero-copy">
              <div className="hero-eyebrow">
                <span className="live-dot" />
                TODAY&apos;S TOP GOSSIP · 今日头瓜
              </div>
              <Link to={`/post/${featured.id}`} className="hero-title-link">
                <h1>{featured.title}</h1>
              </Link>
              <p className="hero-excerpt">{featured.excerpt}</p>
              <div className="hero-meta">
                <Avatar
                  name={featured.author.username}
                  color={featured.author.avatar_color}
                  size={26}
                />
                <span>{featured.author.username}</span>
                <span className="dot">·</span>
                <span>{formatRelativeTime(featured.created_at)}</span>
                <span className="dot">·</span>
                <span className="hero-meta-stat">
                  <Heart size={13} /> {formatCount(featured.like_count)}
                </span>
                <span className="hero-meta-stat">
                  <MessageCircle size={13} /> {formatCount(featured.comment_count)}
                </span>
              </div>
              <Link to={`/post/${featured.id}`} className="btn btn-hero">
                进去吃瓜
                <ArrowRight size={17} />
              </Link>
            </div>
            <HeroArt />
          </section>
        )}

        <div className="category-chip-row mobile-only-chips" aria-label="分区筛选">
          <button
            type="button"
            className={cx('filter-chip', !category && 'active')}
            onClick={() => chooseCategory(null)}
          >
            全部
          </button>
          {meta?.categories.map((cat) => (
            <button
              type="button"
              key={cat.key}
              className={cx('filter-chip', category === cat.key && 'active')}
              onClick={() => chooseCategory(category === cat.key ? null : cat.key)}
            >
              <span>{cat.emoji}</span>
              {cat.label}
            </button>
          ))}
        </div>

        <div className="feed-heading">
          <div>
            <h2>{heading}</h2>
            <p>{subtitle}</p>
          </div>
          <div className="feed-heading-right">
            {q && (
              <button
                type="button"
                className="btn btn-soft btn-small"
                onClick={() => {
                  const next = new URLSearchParams(searchParams);
                  next.delete('q');
                  setSearchParams(next);
                }}
              >
                清除搜索
              </button>
            )}
            {!loading && !error && <span className="feed-count">共 {total} 条</span>}
          </div>
        </div>

        {sort === 'following' && !user && !authLoading ? (
          <EmptyState
            emoji="🔭"
            title="登录后就能看到关注动态"
            description="关注喜欢的瓜友，他们的新瓜会第一时间出现在这里。"
            action={
              <Link
                to={`/login?next=${encodeURIComponent('/?sort=following')}`}
                className="btn btn-primary"
              >
                去登录
              </Link>
            }
          />
        ) : loading ? (
          <FeedSkeleton count={4} />
        ) : error ? (
          <div className="feed-error">
            <div className="feed-error-emoji">🍉</div>
            <h3>瓜田暂时没能加载出来</h3>
            <p>{error}</p>
            <button type="button" className="btn btn-primary" onClick={() => setReloadKey((v) => v + 1)}>
              <RefreshCw size={16} />
              再试一次
            </button>
          </div>
        ) : posts.length === 0 ? (
          <EmptyState
            emoji={q ? '🔍' : '🌱'}
            title={q ? `没搜到和「${q}」有关的瓜` : '这片瓜田还没长出新瓜'}
            description={
              q
                ? '换个关键词试试，或者去广场看看大家最近在聊什么。'
                : '要不要做第一个切瓜的人？把你知道的有趣故事讲给大家听。'
            }
            action={
              q ? (
                <button type="button" className="btn btn-primary" onClick={() => setSearchParams({})}>
                  回瓜田广场
                </button>
              ) : (
                <Link to="/publish" className="btn btn-primary">
                  <PenLine size={16} />
                  切个新瓜
                </Link>
              )
            }
          />
        ) : (
          <>
            <div className="feed-list">
              {posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  onPostChange={handlePostChange}
                  onRequestDelete={setPostToDelete}
                />
              ))}
            </div>
            {hasMore ? (
              <div className="load-more-wrap" ref={sentinelRef} aria-live="polite">
                {loadMoreError ? (
                  <div className="feed-more-status feed-more-error" role="status">
                    <span>后面还有瓜，加载失败了</span>
                    <button
                      type="button"
                      className="feed-more-link"
                      onClick={() => {
                        setLoadMoreError('');
                        void loadMore();
                      }}
                    >
                      重试
                    </button>
                  </div>
                ) : loadingMore ? (
                  <div className="feed-more-status" role="status">
                    <RefreshCw size={15} className="spin" />
                    <span>正在摘瓜…</span>
                  </div>
                ) : (
                  <div className="feed-more-status feed-more-auto">
                    <span className="feed-more-hint">继续下滑，自动加载更多</span>
                    <button type="button" className="feed-more-link" onClick={() => void loadMore()}>
                      手动加载
                    </button>
                  </div>
                )}
              </div>
            ) : posts.length > 4 ? (
              <div className="feed-end">
                <span>· 瓜田到底啦，明天再来看看 ·</span>
              </div>
            ) : null}
          </>
        )}
      </main>

      <aside className="right-rail">
        <div className="rail-sticky">
          <section className="rail-card hot-card">
            <div className="rail-card-head">
              <h3>
                <Flame size={17} />
                今日热瓜榜
              </h3>
              <Link to="/?sort=hot" className="rail-more">
                完整榜单
              </Link>
            </div>
            {hotPosts.length > 0 ? (
              <ol className="hot-list">
                {hotPosts.slice(0, 5).map((post, index) => (
                  <li key={post.id}>
                    <Link to={`/post/${post.id}`} className="hot-item">
                      <span className={`hot-rank rank-${index + 1}`}>
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="hot-content">
                        <strong>{post.title}</strong>
                        <small>
                          {post.category_emoji} {post.category_label} · {formatCount(post.like_count)} 赞 ·{' '}
                          {post.comment_count} 评
                        </small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="rail-skeleton">
                <span className="skeleton skeleton-line w-90" />
                <span className="skeleton skeleton-line w-80" />
                <span className="skeleton skeleton-line w-90" />
              </div>
            )}
            {meta && meta.hot_tags.length > 0 && (
              <>
                <div className="rail-divider" />
                <div className="hot-tag-cloud">
                  {meta.hot_tags.slice(0, 8).map((tag) => (
                    <Link
                      key={tag.name}
                      to={`/?q=${encodeURIComponent(tag.name)}`}
                      className="mini-tag"
                    >
                      #{tag.name}
                    </Link>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="rail-card follow-card">
            <div className="rail-card-head">
              <h3>
                <Users size={17} />
                值得关注的瓜友
              </h3>
            </div>
            {suggestions.length > 0 ? (
              <ul className="suggestion-list">
                {suggestions.map((person) => (
                  <li key={person.id} className="suggestion-item">
                    <Link to={`/u/${person.id}`} className="suggestion-person">
                      <Avatar name={person.username} color={person.avatar_color} size={38} />
                      <span>
                        <strong>{person.username}</strong>
                        <small>{person.bio || `${person.post_count} 颗瓜 · ${person.likes_received} 赞`}</small>
                      </span>
                    </Link>
                    <button
                      type="button"
                      className="btn btn-soft btn-mini"
                      onClick={() => handleFollowSuggestion(person)}
                      disabled={followingBusy === person.id}
                    >
                      {followingBusy === person.id ? '…' : '+ 关注'}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rail-empty">这里的瓜友你都关注啦，去广场逛逛新面孔吧。</p>
            )}
          </section>

          <section className="rail-card pact-card">
            <div className="pact-badge">瓜田公约</div>
            <ul>
              <li>只分享故事，不网暴、不带真实姓名。</li>
              <li>故事可以精彩，但别编造伤害别人的事。</li>
              <li>吃瓜留一线，评论带点甜。</li>
            </ul>
            {meta && (
              <div className="pact-stats">
                <span>{meta.stats.users} 位瓜友</span>
                <span>{meta.stats.posts} 颗瓜</span>
                <span>{meta.stats.comments} 条评论</span>
              </div>
            )}
          </section>
        </div>
      </aside>

      <ConfirmDialog
        open={Boolean(postToDelete)}
        title="确定要摘掉这颗瓜吗？"
        description={
          postToDelete
            ? `「${postToDelete.title}」删除后，下面的评论和互动也会一起消失，无法恢复。`
            : ''
        }
        confirmText="确认删除"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!deleting) setPostToDelete(null);
        }}
      />
    </div>
  );
}
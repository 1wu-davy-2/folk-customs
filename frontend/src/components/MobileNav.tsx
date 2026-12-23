import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Bookmark, Flame, Home, PenLine, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { cx } from '../utils';

export function MobileNav() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const pathname = location.pathname;
  const sort = searchParams.get('sort');
  const tab = searchParams.get('tab');

  const isHome = pathname === '/' && sort !== 'hot';
  const isHot = pathname === '/' && sort === 'hot';
  const isPublish = pathname === '/publish';
  const isBasket = pathname === '/me' && tab === 'bookmarks';
  const isMe = pathname === '/me' && tab !== 'bookmarks';
  const nextForLogin = encodeURIComponent(pathname + location.search);

  return (
    <nav className="mobile-nav" aria-label="移动端导航">
      <Link to="/" className={cx('mobile-nav-item', isHome && 'active')} aria-current={isHome ? 'page' : undefined}>
        <Home size={20} />
        <span>广场</span>
      </Link>
      <Link
        to="/?sort=hot"
        className={cx('mobile-nav-item', isHot && 'active')}
        aria-current={isHot ? 'page' : undefined}
      >
        <Flame size={20} />
        <span>热榜</span>
      </Link>
      <Link
        to="/publish"
        className={cx('mobile-nav-publish', isPublish && 'active')}
        aria-current={isPublish ? 'page' : undefined}
      >
        <PenLine size={21} />
        <span>发瓜</span>
      </Link>
      <Link
        to={user ? '/me?tab=bookmarks' : `/login?next=${encodeURIComponent('/me?tab=bookmarks')}`}
        className={cx('mobile-nav-item', isBasket && 'active')}
        aria-current={isBasket ? 'page' : undefined}
      >
        <Bookmark size={20} />
        <span>瓜筐</span>
      </Link>
      <Link
        to={user ? '/me' : `/login?next=${nextForLogin}`}
        className={cx('mobile-nav-item', isMe && 'active')}
        aria-current={isMe ? 'page' : undefined}
      >
        <UserIcon size={20} />
        <span>我的</span>
      </Link>
    </nav>
  );
}
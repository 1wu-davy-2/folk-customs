import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bookmark,
  ChevronDown,
  Flame,
  LayoutGrid,
  LogOut,
  PenLine,
  Search,
  Shield,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { cx } from '../utils';
import { Avatar, Brand } from './Brand';

export function Header() {
  const { user, loading, logout } = useAuth();
  const { toast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const urlQ = searchParams.get('q') ?? '';
  const [q, setQ] = useState(urlQ);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQ(urlQ);
  }, [urlQ]);

  useEffect(() => {
    setMenuOpen(false);
    setMobileSearchOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!menuOpen) return;
    const onClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = q.trim();
    navigate(trimmed ? `/?q=${encodeURIComponent(trimmed)}` : '/');
    setMobileSearchOpen(false);
  };

  const handleLogout = async () => {
    setMenuOpen(false);
    try {
      await logout();
      toast('已退出登录，欢迎下次来吃瓜', 'info');
      navigate('/');
    } catch {
      toast('退出登录失败，请再试一次', 'error');
    }
  };

  const plazaActive = location.pathname === '/' && searchParams.get('sort') !== 'hot';
  const hotActive = location.pathname === '/' && searchParams.get('sort') === 'hot';
  const basketActive =
    location.pathname === '/me' && searchParams.get('tab') === 'bookmarks';
  const loginHref = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;

  return (
    <header className="site-header">
      <div className="header-inner">
        <Brand />

        <nav className="main-nav" aria-label="主导航">
          <Link to="/" className={cx('nav-link', plazaActive && 'active')}>
            <LayoutGrid size={16} />
            瓜田广场
          </Link>
          <Link to="/?sort=hot" className={cx('nav-link', hotActive && 'active')}>
            <Flame size={16} />
            热瓜榜
          </Link>
          <Link
            to={user ? '/me?tab=bookmarks' : `/login?next=${encodeURIComponent('/me?tab=bookmarks')}`}
            className={cx('nav-link', basketActive && 'active')}
          >
            <Bookmark size={16} />
            我的瓜筐
          </Link>
          {user?.is_admin && (
            <Link to="/admin" className={cx('nav-link', location.pathname === '/admin' && 'active')}>
              <Shield size={16} />
              管理端
            </Link>
          )}
        </nav>

        <div className="header-actions">
          <form className="search-box desktop-search" onSubmit={submitSearch} role="search">
            <Search size={16} aria-hidden="true" />
            <input
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="搜瓜、搜人、搜关键词…"
              aria-label="搜索瓜田"
              maxLength={80}
            />
            {q && (
              <button
                type="button"
                className="search-clear"
                onClick={() => {
                  setQ('');
                  if (urlQ) navigate('/');
                }}
                aria-label="清空搜索"
              >
                <X size={14} />
              </button>
            )}
          </form>

          <button
            type="button"
            className="icon-btn mobile-search-toggle"
            onClick={() => setMobileSearchOpen((v) => !v)}
            aria-label={mobileSearchOpen ? '关闭搜索' : '打开搜索'}
            aria-expanded={mobileSearchOpen}
          >
            {mobileSearchOpen ? <X size={19} /> : <Search size={19} />}
          </button>

          <Link to="/publish" className="btn btn-primary btn-publish">
            <PenLine size={16} />
            <span>切个新瓜</span>
          </Link>

          {loading ? (
            <span className="header-user-placeholder" aria-hidden="true" />
          ) : user ? (
            <div className="user-menu" ref={menuRef}>
              <button
                type="button"
                className="avatar-menu-btn"
                onClick={() => setMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={`${user.username} 的账号菜单`}
              >
                <Avatar name={user.username} color={user.avatar_color} size={36} />
                <ChevronDown size={14} className={cx('chevron', menuOpen && 'open')} />
              </button>
              {menuOpen && (
                <div className="user-dropdown" role="menu">
                  <div className="dropdown-profile">
                    <Avatar name={user.username} color={user.avatar_color} size={42} />
                    <div>
                      <strong>{user.username}</strong>
                      <span>{user.email}</span>
                    </div>
                  </div>
                  <div className="dropdown-divider" />
                  <Link to="/me" className="dropdown-item" role="menuitem">
                    <UserIcon size={16} />
                    我的瓜田
                  </Link>
                  <Link to="/me?tab=bookmarks" className="dropdown-item" role="menuitem">
                    <Bookmark size={16} />
                    我的瓜筐
                  </Link>
                  <Link to="/publish" className="dropdown-item" role="menuitem">
                    <PenLine size={16} />
                    切个新瓜
                  </Link>
                  {user.is_admin && (
                    <Link to="/admin" className="dropdown-item" role="menuitem">
                      <Shield size={16} />
                      管理端
                    </Link>
                  )}
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item dropdown-danger"
                    onClick={handleLogout}
                    role="menuitem"
                  >
                    <LogOut size={16} />
                    退出登录
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link to={loginHref} className="btn btn-soft btn-login">
              <UserIcon size={16} />
              <span>登录</span>
            </Link>
          )}
        </div>
      </div>

      {mobileSearchOpen && (
        <div className="mobile-search-row">
          <form className="search-box mobile-search" onSubmit={submitSearch} role="search">
            <Search size={17} aria-hidden="true" />
            <input
              autoFocus
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="搜瓜、搜人、搜关键词…"
              aria-label="搜索瓜田"
              maxLength={80}
            />
            <button type="submit" className="btn btn-primary btn-small">
              搜索
            </button>
          </form>
        </div>
      )}
    </header>
  );
}
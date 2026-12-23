import { useEffect, type ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigationType,
} from 'react-router-dom';
import { readScrollPosition, saveScrollPosition } from './navigationState';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { MobileNav } from './components/MobileNav';
import { NotificationPopup } from './components/NotificationPopup';
import { PageLoader } from './components/Skeleton';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PostDetailPage } from './pages/PostDetailPage';
import { ProfilePage } from './pages/ProfilePage';
import { PublishPage } from './pages/PublishPage';
import { cx } from './utils';

const MAX_RESTORE_RETRIES = 10;
const RESTORE_RETRY_INTERVAL = 50;

function ScrollToTop() {
  const location = useLocation();
  const navType = useNavigationType();
  const locationKey = location.key;

  // 持续记录当前路由条目的滚动位置（rAF 节流，passive 监听）
  useEffect(() => {
    const pathNow = location.pathname + location.search;
    const lastYRef = { current: window.scrollY };
    let ticking = false;
    // 路由切换时 history 的 pathname 会先于 React 卸载旧页面变化，
    // 此时旧页面 DOM 被移除会导致 scrollY 被浏览器钳制为 0，不能把这个 0 当成用户滚动保存。
    const isSameRoute = () => window.location.pathname + window.location.search === pathNow;
    const record = () => {
      ticking = false;
      if (isSameRoute()) saveScrollPosition(locationKey, window.scrollY);
    };
    const onScroll = () => {
      if (!isSameRoute()) return;
      lastYRef.current = window.scrollY;
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(record);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      saveScrollPosition(locationKey, isSameRoute() ? window.scrollY : lastYRef.current);
    };
  }, [locationKey, location.pathname, location.search]);

  useEffect(() => {
    // 交给我们的还原逻辑控制，避免浏览器原生滚动还原与缓存列表渲染互相打架
    const previousScrollRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => {
      window.history.scrollRestoration = previousScrollRestoration;
    };
  }, []);

  useEffect(() => {
    if (location.hash) return; // 维持原行为：带 hash 时不干预滚动
    let cancelled = false;
    let retries = 0;
    let timer: number | undefined;

    const restore = () => {
      if (cancelled) return;
      const target = navType === 'POP' ? readScrollPosition(locationKey) : null;
      if (target == null) {
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }
      // 异步内容尚未渲染完、文档高度不足时短暂重试；否则直接还原
      if (document.documentElement.scrollHeight >= target || retries >= MAX_RESTORE_RETRIES) {
        window.scrollTo({ top: target, behavior: 'auto' });
        return;
      }
      retries += 1;
      timer = window.setTimeout(restore, RESTORE_RETRY_INTERVAL);
    };

    const raf = requestAnimationFrame(restore);

    // 用户主动滚动后取消待重试，再次导航时由 cleanup 取消
    const onUserScroll = () => {
      if (retries > 0 && !cancelled) {
        cancelled = true;
        window.clearTimeout(timer);
      }
    };
    window.addEventListener('scroll', onUserScroll, { passive: true });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onUserScroll);
    };
  }, [locationKey, navType, location.hash, location.pathname, location.search]);

  return null;
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="protected-loader">
        <PageLoader label="正在确认你的瓜田通行证…" />
      </div>
    );
  }
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="protected-loader">
        <PageLoader label="正在确认管理端权限…" />
      </div>
    );
  }
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (!user.is_admin) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function AppLayout() {
  const location = useLocation();
  const hideChrome =
    location.pathname === '/login' ||
    location.pathname === '/register' ||
    location.pathname === '/forgot-password' ||
    location.pathname === '/reset-password' ||
    location.pathname.startsWith('/admin');

  return (
    <div className={cx('app-shell', hideChrome && 'app-auth-shell')}>
      {!hideChrome && <Header />}
      <div className="app-main">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/forgot-password" element={<AuthPage mode="forgot" />} />
          <Route path="/reset-password" element={<AuthPage mode="reset" />} />
          <Route path="/post/:id" element={<PostDetailPage />} />
          <Route
            path="/publish"
            element={
              <ProtectedRoute>
                <PublishPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/me"
            element={
              <ProtectedRoute>
                <ProfilePage />
              </ProtectedRoute>
            }
          />
          <Route path="/u/:id" element={<ProfilePage />} />
          <Route
            path="/admin"
            element={
              <AdminRoute>
                <AdminPage />
              </AdminRoute>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </div>
      {!hideChrome && <Footer />}
      {!hideChrome && <MobileNav />}
      {!hideChrome && <NotificationPopup />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ToastProvider>
        <AuthProvider>
          <ScrollToTop />
          <AppLayout />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
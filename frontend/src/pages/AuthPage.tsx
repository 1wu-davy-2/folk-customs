import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { ApiError } from '../api';
import { Brand } from '../components/Brand';
import { HeroArt } from '../components/HeroArt';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { getErrorMessage, safeNext } from '../utils';

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const USERNAME_RE = /^[A-Za-z0-9_\-\u4e00-\u9fff]+$/;

export type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

export function AuthPage({ mode }: { mode: AuthMode }) {
  const isLogin = mode === 'login';
  const isRegister = mode === 'register';
  const isForgot = mode === 'forgot';
  const isReset = mode === 'reset';
  const [searchParams] = useSearchParams();
  const next = safeNext(searchParams.get('next'));
  const prefillEmail = isReset ? (searchParams.get('email') || '').trim() : '';
  const navigate = useNavigate();
  const {
    user,
    loading,
    login,
    register,
    verifyEmail,
    resendCode,
    forgotPassword,
    resetPassword,
  } = useAuth();
  const { toast } = useToast();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState(prefillEmail);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // register 的第二步：邮箱验证码
  const [step, setStep] = useState<'form' | 'verify'>('form');
  const [verifyEmailAddr, setVerifyEmailAddr] = useState('');
  const [unverifiedEmail, setUnverifiedEmail] = useState('');
  const [cooldown, setCooldown] = useState(isReset && prefillEmail ? 60 : 0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((value) => (value <= 1 ? 0 : value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  if (!loading && user && !isReset) {
    return <Navigate to={next} replace />;
  }

  const switchHref = (target: '/login' | '/register' | '/forgot-password') =>
    next !== '/' && (target === '/login' || target === '/register')
      ? `${target}?next=${encodeURIComponent(next)}`
      : target;

  const validate = () => {
    const nextErrors: Record<string, string> = {};
    if (isRegister) {
      const name = username.trim();
      if (name.length < 2 || name.length > 20) {
        nextErrors.username = '用户名长度需为 2-20 个字符';
      } else if (!USERNAME_RE.test(name)) {
        nextErrors.username = '只能包含中文、字母、数字、下划线或短横线';
      }
    }
    const mail = email.trim();
    if (isLogin) {
      if (!mail) nextErrors.email = '请输入邮箱或用户名';
    } else {
      if (!mail) nextErrors.email = '请输入邮箱';
      else if (!EMAIL_RE.test(mail)) nextErrors.email = '请输入有效的邮箱地址';
    }
    if (isRegister) {
      const mobile = phone.trim();
      if (!mobile) nextErrors.phone = '请输入手机号';
      else if (!/^1[3-9]\d{9}$/.test(mobile)) nextErrors.phone = '请输入有效的 11 位手机号';
    }
    if (!isForgot) {
      if (!password) {
        nextErrors.password = '请输入密码';
      } else if (!isLogin && password.length < 8) {
        nextErrors.password = '密码至少需要 8 个字符';
      }
      if (!isLogin) {
        if (!confirm) nextErrors.confirm = '请再输入一次密码';
        else if (confirm !== password) nextErrors.confirm = '两次输入的密码不一致';
      }
    }
    if (isReset) {
      if (!/^\d{6}$/.test(code.trim())) nextErrors.code = '请输入邮箱里的 6 位数字验证码';
    }
    return nextErrors;
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors = validate();
    setErrors(nextErrors);
    setFormError('');
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    try {
      if (isLogin) {
        const loggedIn = await login(email.trim(), password);
        toast(`欢迎回来，${loggedIn.username}`);
        if (loggedIn.is_admin && next === '/') {
          navigate('/admin', { replace: true });
        } else {
          navigate(next, { replace: true });
        }
      } else if (isRegister) {
        const res = await register(username.trim(), email.trim(), phone.trim(), password);
        setVerifyEmailAddr(res.email);
        setCode('');
        setStep('verify');
        setUnverifiedEmail('');
        setCooldown(60);
        toast('验证码已发送到你的邮箱，去查收吧');
      } else if (isForgot) {
        const message = await forgotPassword(email.trim());
        toast(message);
        navigate(`/reset-password?email=${encodeURIComponent(email.trim())}`);
      } else if (isReset) {
        const message = await resetPassword(email.trim(), code.trim(), password);
        toast(message);
        navigate(switchHref('/login'), { replace: true });
      }
    } catch (error) {
      if (
        isLogin &&
        error instanceof ApiError &&
        error.status === 403 &&
        error.message.includes('验证')
      ) {
        setUnverifiedEmail(email.trim());
      }
      setFormError(getErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifySubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError('');
    if (!/^\d{6}$/.test(code.trim())) {
      setErrors({ code: '请输入邮箱里的 6 位数字验证码' });
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      const verified = await verifyEmail(verifyEmailAddr, code.trim());
      toast(`邮箱验证成功，欢迎搬进瓜田，${verified.username}`);
      navigate(next, { replace: true });
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async (targetEmail: string, purpose: 'register' | 'reset') => {
    setFormError('');
    try {
      const message = await resendCode(targetEmail, purpose);
      setCooldown(60);
      toast(message);
    } catch (error) {
      setFormError(getErrorMessage(error));
    }
  };

  const handleResendFromLogin = async () => {
    if (!unverifiedEmail) return;
    setFormError('');
    try {
      const message = await resendCode(unverifiedEmail, 'register');
      setVerifyEmailAddr(unverifiedEmail);
      setUnverifiedEmail('');
      setCode('');
      setStep('verify');
      setCooldown(60);
      toast(message);
    } catch (error) {
      setFormError(getErrorMessage(error));
    }
  };

  const kicker = isLogin
    ? 'WELCOME BACK'
    : isRegister
      ? step === 'verify'
        ? 'VERIFY YOUR EMAIL'
        : 'JOIN GUA TIAN'
      : isForgot
        ? 'FORGOT PASSWORD'
        : 'RESET PASSWORD';

  const heading = isLogin
    ? '欢迎回来，瓜友'
    : isRegister
      ? step === 'verify'
        ? '还差一步，验证邮箱'
        : '搬进瓜田，一起听故事'
      : isForgot
        ? '忘记密码？别急'
        : '设置一个新密码';

  const subtitle = isLogin
    ? '登录后可以点赞、收藏、评论，还能关注喜欢的瓜友。登录状态会在这台设备保留 7 天。'
    : isRegister
      ? step === 'verify'
        ? '输入发到你邮箱的 6 位验证码，验证通过后会自动登录。'
        : '注册一个账号，验证邮箱后就能拥有自己的瓜田和瓜筐。'
      : isForgot
        ? '输入注册时用的邮箱，我们会给你发一封带 6 位验证码的邮件。'
        : '输入邮箱收到的 6 位验证码，然后设置新密码。重置后其他设备会被登出。';

  return (
    <div className="auth-page">
      <div className="auth-shell">
        <section className="auth-visual">
          <div className="auth-visual-top">
            <Brand light />
            <span className="auth-visual-tag">个人八卦分享小站</span>
          </div>

          <div className="auth-quote">
            <span className="auth-kicker">WELCOME TO GUA TIAN</span>
            <h1>
              人生已经够苦了，
              <br />
              瓜要挑甜的吃。
            </h1>
            <p>
              一个只讲保熟故事的小地方。蹲前排、听故事、留两句评论，
              或者干脆自己切一颗新瓜。
            </p>
          </div>

          <HeroArt compact />

          <div className="auth-ticker">
            <span className="auth-ticker-label">今日热瓜</span>
            <div className="auth-ticker-items">
              <span>合租室友的旧车票</span>
              <i>✦</i>
              <span>总监的奶茶调研</span>
              <i>✦</i>
              <span>图书馆豆浆暗号</span>
              <i>✦</i>
              <span>爱按电梯的柯基</span>
            </div>
          </div>
        </section>

        <section className="auth-form-panel">
          <Link to="/" className="auth-back">
            <ArrowLeft size={16} />
            先回瓜田逛逛
          </Link>

          <div className="auth-form-wrap">
            <span className="auth-form-kicker">{kicker}</span>
            <h2>{heading}</h2>
            <p className="auth-form-sub">{subtitle}</p>

            {formError && (
              <div className="form-error" role="alert">
                {formError}
                {isLogin && unverifiedEmail && (
                  <button
                    type="button"
                    className="auth-inline-action"
                    onClick={handleResendFromLogin}
                  >
                    重新发送验证邮件
                  </button>
                )}
              </div>
            )}

            {isRegister && step === 'verify' ? (
              <form className="auth-form" onSubmit={handleVerifySubmit} noValidate>
                <div className="auth-verify-note">
                  <ShieldCheck size={18} aria-hidden="true" />
                  <span>
                    验证码已发送至 <strong>{verifyEmailAddr}</strong>，10 分钟内有效。
                    没收到可以看看垃圾箱，或稍后重新发送。
                  </span>
                </div>

                <div className="field">
                  <label htmlFor="auth-code">邮箱验证码</label>
                  <div className={`input-wrap ${errors.code ? 'has-error' : ''}`}>
                    <KeyRound size={17} aria-hidden="true" />
                    <input
                      id="auth-code"
                      name="code"
                      className="code-input"
                      value={code}
                      onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="6 位数字验证码"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                    />
                  </div>
                  {errors.code && <span className="field-error">{errors.code}</span>}
                </div>

                <button type="submit" className="btn btn-primary btn-auth-submit" disabled={submitting}>
                  {submitting ? '正在验证…' : '验证邮箱，进入瓜田'}
                  {!submitting && <ArrowRight size={18} />}
                </button>

                <div className="auth-verify-actions">
                  <button
                    type="button"
                    className="auth-text-btn"
                    disabled={cooldown > 0 || submitting}
                    onClick={() => void handleResend(verifyEmailAddr, 'register')}
                  >
                    {cooldown > 0 ? `重新发送（${cooldown}s）` : '重新发送验证码'}
                  </button>
                  <button
                    type="button"
                    className="auth-text-btn"
                    disabled={submitting}
                    onClick={() => {
                      setStep('form');
                      setCode('');
                      setErrors({});
                      setFormError('');
                    }}
                  >
                    邮箱填错了？返回修改
                  </button>
                </div>
              </form>
            ) : (
              <form className="auth-form" onSubmit={handleSubmit} noValidate>
                {isRegister && (
                  <div className="field">
                    <label htmlFor="auth-username">昵称</label>
                    <div className={`input-wrap ${errors.username ? 'has-error' : ''}`}>
                      <UserRound size={17} aria-hidden="true" />
                      <input
                        id="auth-username"
                        name="username"
                        value={username}
                        onChange={(event) => setUsername(event.target.value)}
                        placeholder="想在瓜田里叫什么？"
                        maxLength={20}
                        autoComplete="nickname"
                      />
                    </div>
                    {errors.username && <span className="field-error">{errors.username}</span>}
                  </div>
                )}

                {isRegister && (
                  <div className="field">
                    <label htmlFor="auth-phone">手机号</label>
                    <div className={`input-wrap ${errors.phone ? 'has-error' : ''}`}>
                      <Phone size={17} aria-hidden="true" />
                      <input
                        id="auth-phone"
                        name="phone"
                        type="tel"
                        value={phone}
                        onChange={(event) => setPhone(event.target.value.replace(/\D/g, '').slice(0, 11))}
                        placeholder="11 位手机号"
                        inputMode="tel"
                        maxLength={11}
                        autoComplete="tel"
                      />
                    </div>
                    {errors.phone && <span className="field-error">{errors.phone}</span>}
                  </div>
                )}

                <div className="field">
                  <label htmlFor="auth-email">{isLogin ? '邮箱或用户名' : '邮箱'}</label>
                  <div className={`input-wrap ${errors.email ? 'has-error' : ''}`}>
                    <Mail size={17} aria-hidden="true" />
                    <input
                      id="auth-email"
                      name="email"
                      type={isLogin ? 'text' : 'email'}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder={isLogin ? '邮箱或用户名' : 'you@example.com'}
                      maxLength={255}
                      autoComplete="email"
                    />
                  </div>
                  {errors.email && <span className="field-error">{errors.email}</span>}
                </div>

                {isReset && (
                  <div className="field">
                    <label htmlFor="auth-code">邮箱验证码</label>
                    <div className={`input-wrap ${errors.code ? 'has-error' : ''}`}>
                      <KeyRound size={17} aria-hidden="true" />
                      <input
                        id="auth-code"
                        name="code"
                        className="code-input"
                        value={code}
                        onChange={(event) =>
                          setCode(event.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        placeholder="6 位数字验证码"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                      />
                    </div>
                    {errors.code && <span className="field-error">{errors.code}</span>}
                    <div className="auth-code-row">
                      <span>验证码 10 分钟内有效</span>
                      <button
                        type="button"
                        className="auth-text-btn"
                        disabled={cooldown > 0 || submitting}
                        onClick={() => void handleResend(email.trim(), 'reset')}
                      >
                        {cooldown > 0 ? `重新发送（${cooldown}s）` : '重新发送验证码'}
                      </button>
                    </div>
                  </div>
                )}

                {!isForgot && (
                  <div className="field">
                    <div className="field-label-row">
                      <label htmlFor="auth-password">密码</label>
                      {isLogin && (
                        <Link to={switchHref('/forgot-password')} className="auth-forgot-link">
                          忘记密码？
                        </Link>
                      )}
                    </div>
                    <div className={`input-wrap ${errors.password ? 'has-error' : ''}`}>
                      <Lock size={17} aria-hidden="true" />
                      <input
                        id="auth-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder={
                          isLogin ? '输入密码' : isReset ? '设置新密码，至少 8 个字符' : '至少 8 个字符'
                        }
                        maxLength={64}
                        autoComplete={isLogin ? 'current-password' : 'new-password'}
                      />
                      <button
                        type="button"
                        className="input-action"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? '隐藏密码' : '显示密码'}
                      >
                        {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    {errors.password && <span className="field-error">{errors.password}</span>}
                  </div>
                )}

                {!isLogin && !isForgot && (
                  <div className="field">
                    <label htmlFor="auth-confirm">确认密码</label>
                    <div className={`input-wrap ${errors.confirm ? 'has-error' : ''}`}>
                      <Lock size={17} aria-hidden="true" />
                      <input
                        id="auth-confirm"
                        name="confirm"
                        type={showConfirm ? 'text' : 'password'}
                        value={confirm}
                        onChange={(event) => setConfirm(event.target.value)}
                        placeholder="再输入一次密码"
                        maxLength={64}
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        className="input-action"
                        onClick={() => setShowConfirm((v) => !v)}
                        aria-label={showConfirm ? '隐藏密码' : '显示密码'}
                      >
                        {showConfirm ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    {errors.confirm && <span className="field-error">{errors.confirm}</span>}
                  </div>
                )}

                <button type="submit" className="btn btn-primary btn-auth-submit" disabled={submitting}>
                  {submitting
                    ? '正在处理…'
                    : isLogin
                      ? '登录，开吃'
                      : isRegister
                        ? '注册，获取验证码'
                        : isForgot
                          ? '发送重置验证码'
                          : '重置密码'}
                  {!submitting && <ArrowRight size={18} />}
                </button>
              </form>
            )}

            <p className="auth-switch">
              {isLogin ? (
                <>
                  还没有账号？
                  <Link to={switchHref('/register')}>去注册一个</Link>
                </>
              ) : isRegister ? (
                <>
                  已经有账号了？
                  <Link to={switchHref('/login')}>直接登录</Link>
                </>
              ) : isForgot ? (
                <>
                  想起密码了？
                  <Link to={switchHref('/login')}>去登录</Link>
                </>
              ) : (
                <>
                  完成重置后，
                  <Link to={switchHref('/login')}>去登录</Link>
                </>
              )}
            </p>

            <p className="auth-legal">
              注册即表示同意《瓜田公约》：只分享故事，不网暴，不带真实姓名。
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
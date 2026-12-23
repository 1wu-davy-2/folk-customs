import { Link } from 'react-router-dom';
import { BrandMark } from './Brand';

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <BrandMark size={36} />
          <div>
            <strong>瓜田 GUA TIAN</strong>
            <p>今天的瓜，趁热吃。只分享保熟的故事。</p>
          </div>
        </div>
        <div className="footer-links">
          <Link to="/">瓜田广场</Link>
          <Link to="/?sort=hot">热瓜榜</Link>
          <Link to="/publish">切个新瓜</Link>
          <a href="/api/docs" target="_blank" rel="noreferrer">
            API 文档
          </a>
        </div>
        <div className="footer-meta">
          <span>个人八卦分享小站</span>
          <span>© 2026 瓜田 GUA TIAN</span>
        </div>
      </div>
    </footer>
  );
}
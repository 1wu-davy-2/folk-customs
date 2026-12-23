import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';

export function NotFoundPage() {
  return (
    <div className="not-found-page">
      <div className="not-found-art" aria-hidden="true">
        <span className="not-found-404">4</span>
        <span className="not-found-melon">🍉</span>
        <span className="not-found-404">4</span>
      </div>
      <h1>这片瓜田还没开垦</h1>
      <p>你要找的页面可能被吃掉了，或者链接走错了田埂。</p>
      <div className="not-found-actions">
        <Link to="/" className="btn btn-primary">
          <Compass size={17} />
          回瓜田广场
        </Link>
        <button type="button" className="btn btn-soft" onClick={() => window.history.back()}>
          <ArrowLeft size={17} />
          返回上一页
        </button>
      </div>
    </div>
  );
}
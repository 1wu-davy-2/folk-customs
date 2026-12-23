import type { ReactNode } from 'react';

export function PostCardSkeleton() {
  return (
    <div className="post-card post-card-skeleton" aria-hidden="true">
      <div className="skeleton-row">
        <span className="skeleton skeleton-avatar" />
        <div className="skeleton-lines">
          <span className="skeleton skeleton-line w-30" />
          <span className="skeleton skeleton-line w-20 short" />
        </div>
      </div>
      <span className="skeleton skeleton-line w-80 tall" />
      <span className="skeleton skeleton-line w-90" />
      <span className="skeleton skeleton-line w-70" />
      <div className="skeleton-row footer">
        <span className="skeleton skeleton-pill" />
        <span className="skeleton skeleton-pill" />
        <span className="skeleton skeleton-pill" />
      </div>
    </div>
  );
}

export function FeedSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="feed-list">
      {Array.from({ length: count }).map((_, index) => (
        <PostCardSkeleton key={index} />
      ))}
    </div>
  );
}

export function PageLoader({ label = '正在切瓜…' }: { label?: string }) {
  return (
    <div className="page-loader">
      <span className="loader-melon" aria-hidden="true">
        🍉
      </span>
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  emoji = '🍉',
  title,
  description,
  action,
}: {
  emoji?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-emoji" aria-hidden="true">
        {emoji}
      </div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
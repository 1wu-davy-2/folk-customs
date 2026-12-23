import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Play } from 'lucide-react';
import type { MediaItem } from '../types';
import { cx } from '../utils';
import { ImageLightbox } from './ImageLightbox';

interface MediaGridProps {
  media: MediaItem[];
  postId?: number;
  variant?: 'card' | 'detail' | 'preview';
  /** detail 下由外部统一持有图集时，点击图片走该回调；不传则保持内部 lightbox。 */
  onOpenImage?: (item: MediaItem) => void;
}

export function MediaGrid({ media, postId, variant = 'card', onOpenImage }: MediaGridProps) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const images = media.filter((item) => item.media_type === 'image' && item.url);
  const videos = media.filter((item) => item.media_type === 'video' && item.url);
  if (images.length === 0 && videos.length === 0) return null;

  const visibleImages = variant === 'detail' ? images : images.slice(0, 4);
  const hiddenCount = images.length - visibleImages.length;

  return (
    <div className={cx('post-media', `post-media-${variant}`)}>
      {visibleImages.length > 0 && (
        <div className={cx('media-grid', `media-count-${Math.min(visibleImages.length, 4)}`)}>
          {visibleImages.map((item, index) => {
            const src = item.url as string;
            const image = (
              <img
                src={src}
                alt={item.original_name || `配图 ${index + 1}`}
                loading="lazy"
                decoding="async"
              />
            );
            return (
              <div className="media-cell" key={item.id ?? item.object_key}>
                {variant === 'card' && postId ? (
                  <Link to={`/post/${postId}`} className="media-link" aria-label="查看瓜的详情">
                    {image}
                  </Link>
                ) : variant === 'preview' ? (
                  <div className="media-link">{image}</div>
                ) : (
                  <button
                    type="button"
                    className="media-link media-link-button"
                    aria-label="查看大图"
                    onClick={() => {
                      if (onOpenImage) onOpenImage(item);
                      else setLightboxIndex(index);
                    }}
                  >
                    {image}
                  </button>
                )}
                {hiddenCount > 0 && index === visibleImages.length - 1 && (
                  <span className="media-more">+{hiddenCount}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {videos.map((item) => (
        <div className="media-video" key={item.id ?? item.object_key}>
          <video
            src={item.url}
            controls
            playsInline
            preload="metadata"
            aria-label={item.original_name || '视频'}
          />
          {variant !== 'detail' && (
            <span className="media-video-badge">
              <Play size={12} fill="currentColor" />
              视频
            </span>
          )}
        </div>
      ))}

      {variant === 'detail' && !onOpenImage && lightboxIndex !== null && (
        <ImageLightbox
          images={images}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onIndexChange={setLightboxIndex}
        />
      )}
    </div>
  );
}
import { useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { MediaItem } from '../types';

interface ImageLightboxProps {
  images: MediaItem[];
  index: number;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}

/** 站内大图预览：点击帖子图片时打开，不跳转 OSS 原始地址。 */
export function ImageLightbox({ images, index, onClose, onIndexChange }: ImageLightboxProps) {
  const image = images[index];
  const count = images.length;

  const goPrev = useCallback(() => {
    if (count > 1) onIndexChange((index - 1 + count) % count);
  }, [count, index, onIndexChange]);

  const goNext = useCallback(() => {
    if (count > 1) onIndexChange((index + 1) % count);
  }, [count, index, onIndexChange]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [goNext, goPrev, onClose]);

  if (!image) return null;

  return createPortal(
    <div
      className="media-lightbox-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="查看大图"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button
        type="button"
        className="media-lightbox-close"
        aria-label="关闭大图"
        onClick={onClose}
      >
        <X size={20} />
      </button>

      {count > 1 && (
        <button
          type="button"
          className="media-lightbox-nav media-lightbox-nav--prev"
          aria-label="上一张"
          onClick={goPrev}
        >
          <ChevronLeft size={24} />
        </button>
      )}

      <img
        className="media-lightbox-img"
        src={image.url}
        alt={image.original_name || '大图'}
        referrerPolicy="no-referrer"
        onMouseDown={(event) => event.stopPropagation()}
      />

      {count > 1 && (
        <button
          type="button"
          className="media-lightbox-nav media-lightbox-nav--next"
          aria-label="下一张"
          onClick={goNext}
        >
          <ChevronRight size={24} />
        </button>
      )}

      <div className="media-lightbox-footer">
        {image.original_name ? (
          <span className="media-lightbox-name">{image.original_name}</span>
        ) : null}
        {count > 1 ? (
          <span className="media-lightbox-count">
            {index + 1} / {count}
          </span>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
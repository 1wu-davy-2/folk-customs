import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent, TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { MediaItem } from '../types';

interface ImageLightboxProps {
  images: MediaItem[];
  index: number;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}

/** 横向滑动切换的位移阈值（px）。 */
const SWIPE_THRESHOLD = 40;
/** 横向位移需明显大于纵向位移，才算左右滑动。 */
const SWIPE_AXIS_RATIO = 1.2;

/** 站内大图预览：点击帖子图片时打开，不跳转 OSS 原始地址。 */
export function ImageLightbox({ images, index, onClose, onIndexChange }: ImageLightboxProps) {
  const image = images[index];
  const count = images.length;

  // 拖动时图片跟手的横向位移（px），松手回弹。
  const [dragX, setDragX] = useState(0);
  const dragRef = useRef({ startX: 0, startY: 0, active: false, dx: 0, dy: 0 });
  // 滑动切换后抑制浏览器合成的 click，避免误触发关闭。
  const suppressClickRef = useRef(false);

  const goPrev = useCallback(() => {
    if (count > 1) onIndexChange((index - 1 + count) % count);
  }, [count, index, onIndexChange]);

  const goNext = useCallback(() => {
    if (count > 1) onIndexChange((index + 1) % count);
  }, [count, index, onIndexChange]);

  // 切换图片后重置拖动状态。
  useEffect(() => {
    setDragX(0);
  }, [index]);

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

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    dragRef.current = { startX: touch.clientX, startY: touch.clientY, active: true, dx: 0, dy: 0 };
    setDragX(0);
  };

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active) return;
    const touch = event.touches[0];
    const dx = touch.clientX - drag.startX;
    const dy = touch.clientY - drag.startY;
    drag.dx = dx;
    drag.dy = dy;
    // 仅在横向主导时跟手，避免上下拖动把图片带偏。
    if (Math.abs(dx) > Math.abs(dy) * SWIPE_AXIS_RATIO) {
      setDragX(dx);
    }
  };

  const handleTouchEnd = () => {
    const drag = dragRef.current;
    if (!drag.active) return;
    drag.active = false;
    const { dx, dy } = drag;
    const horizontalDominant = Math.abs(dx) > Math.abs(dy) * SWIPE_AXIS_RATIO;
    if (Math.abs(dx) >= SWIPE_THRESHOLD && horizontalDominant) {
      // 标记抑制合成 click；窗口兜底清理。
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 300);
      if (dx < 0) goNext();
      else goPrev();
    }
    setDragX(0);
  };

  const handleOverlayClick = (event: MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    // 只点遮罩空白背景才关闭，点到图片/按钮不在这里处理。
    if (event.target === event.currentTarget) onClose();
  };

  const handleImgClick = (event: MouseEvent<HTMLImageElement>) => {
    event.stopPropagation();
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onClose();
  };

  if (!image) return null;

  return createPortal(
    <div
      className="media-lightbox-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="查看大图"
      style={{ touchAction: 'none' }}
      onClick={handleOverlayClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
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
        style={{
          cursor: 'zoom-out',
          transform: dragX !== 0 ? `translateX(${dragX}px)` : undefined,
          transition: dragX !== 0 ? 'none' : 'transform 200ms ease',
        }}
        onClick={handleImgClick}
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

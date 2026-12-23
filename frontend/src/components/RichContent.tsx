import { useState } from 'react';
import type { MediaItem } from '../types';
import { cx } from '../utils';
import { parseRichContent } from '../richContent';
import { ImageLightbox } from './ImageLightbox';
import { MediaGrid } from './MediaGrid';

interface RichContentProps {
  content: string;
  media: MediaItem[];
  variant?: 'detail' | 'preview';
}

/**
 * 按正文里的【图1】/【视频1】标记渲染图文混排内容。
 * 未写进正文的媒体会用 MediaGrid 继续附在末尾，老帖子保持原样。
 */
export function RichContent({ content, media, variant = 'detail' }: RichContentProps) {
  const { blocks, remaining } = parseRichContent(content, media);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // 正文中的内联图与末尾剩余图片合并为同一个图集，可连续滑动切换。
  const allImages = media.filter((item) => item.media_type === 'image' && item.url);

  const openImage = (item: MediaItem) => {
    const imageIndex = allImages.findIndex(
      (entry) => entry.object_key === item.object_key,
    );
    if (imageIndex >= 0) setLightboxIndex(imageIndex);
  };

  if (variant === 'preview') {
    return (
      <div className="rich-preview">
        {blocks.map((block) =>
          block.kind === 'text' ? (
            <p className="post-excerpt rich-preview-text" key={block.key}>
              {block.text}
            </p>
          ) : (
            <div
              className={cx(
                'rich-preview-media',
                block.item.media_type === 'video' && 'rich-preview-video',
              )}
              key={block.key}
            >
              {block.item.media_type === 'image' ? (
                <img
                  src={block.item.url}
                  alt={block.item.original_name || '配图'}
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <video
                  src={block.item.url}
                  muted
                  playsInline
                  preload="metadata"
                  aria-label={block.item.original_name || '视频'}
                />
              )}
            </div>
          ),
        )}
        {remaining.length > 0 && <MediaGrid media={remaining} variant="preview" />}
      </div>
    );
  }

  return (
    <>
      <div className="article-content rich-content">
        {blocks.map((block) =>
          block.kind === 'text' ? (
            <div className="rich-text-block" key={block.key}>
              {block.text}
            </div>
          ) : block.item.media_type === 'image' ? (
            <figure className="rich-media-block rich-media-image" key={block.key}>
              <button
                type="button"
                className="rich-media-button"
                aria-label="查看大图"
                onClick={() => openImage(block.item)}
              >
                <img
                  src={block.item.url}
                  alt={block.item.original_name || '配图'}
                  loading="lazy"
                  decoding="async"
                />
              </button>
            </figure>
          ) : (
            <figure className="rich-media-block rich-media-video" key={block.key}>
              <video
                src={block.item.url}
                controls
                playsInline
                preload="metadata"
                aria-label={block.item.original_name || '视频'}
              />
            </figure>
          ),
        )}
      </div>
      {remaining.length > 0 && (
        <MediaGrid media={remaining} variant="detail" onOpenImage={openImage} />
      )}
      {lightboxIndex !== null && (
        <ImageLightbox
          images={allImages}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onIndexChange={setLightboxIndex}
        />
      )}
    </>
  );
}
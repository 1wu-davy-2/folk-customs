import type { MediaItem } from '../types';
import { cx } from '../utils';
import { parseRichContent } from '../richContent';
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
              <a href={block.item.url} target="_blank" rel="noreferrer" aria-label="查看大图">
                <img
                  src={block.item.url}
                  alt={block.item.original_name || '配图'}
                  loading="lazy"
                  decoding="async"
                />
              </a>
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
      {remaining.length > 0 && <MediaGrid media={remaining} variant="detail" />}
    </>
  );
}
import type { MediaItem } from './types';

/**
 * 正文里用于定位图片 / 视频的轻量标记：
 *   【图1】【图2】… 按图片在媒体列表中的先后顺序对应
 *   【视频1】… 按视频顺序对应
 * 没有写进正文的媒体会继续以原有图集形式附在正文末尾。
 */
export const MEDIA_TOKEN_RE = /【(图|视频)(\d+)】/g;

export type RichBlock =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'media'; key: string; item: MediaItem; token: string };

export interface ParsedRichContent {
  blocks: RichBlock[];
  /** 没被正文标记引用的媒体，仍按原来的图集样式展示。 */
  remaining: MediaItem[];
  inlineKeys: Set<string>;
  hasInline: boolean;
}

export function stripMediaTokens(content: string): string {
  return content.replace(/【(?:图|视频)\d+】/g, '');
}

/** 正文字数：不把 【图1】/【视频1】 这类排版标记算进去。 */
export function plainContentLength(content: string): number {
  return stripMediaTokens(content).trim().length;
}

function kindPool(media: MediaItem[], mediaType: MediaItem['media_type']) {
  return media.filter((item) => item.media_type === mediaType);
}

/** 媒体在正文中对应的标记，例如第 2 张图片 → 【图2】。 */
export function mediaToken(item: MediaItem, media: MediaItem[]): string {
  const pool = kindPool(media, item.media_type);
  const index = pool.findIndex((entry) => entry.object_key === item.object_key);
  if (index < 0) return '';
  return item.media_type === 'image' ? `【图${index + 1}】` : `【视频${index + 1}】`;
}

/** 草稿角标，例如 图1 / 视频1。 */
export function mediaOrdinalLabel(item: MediaItem, media: MediaItem[]): string {
  const pool = kindPool(media, item.media_type);
  const index = pool.findIndex((entry) => entry.object_key === item.object_key);
  const n = index >= 0 ? index + 1 : 1;
  return item.media_type === 'image' ? `图${n}` : `视频${n}`;
}

/** 在光标处插入媒体标记，并自动补齐段落间的空行。 */
export function insertMediaToken(
  content: string,
  token: string,
  start: number,
  end: number,
): { content: string; caret: number } {
  const safeStart = Math.max(0, Math.min(start, content.length));
  const safeEnd = Math.max(safeStart, Math.min(end, content.length));
  const before = content.slice(0, safeStart);
  const after = content.slice(safeEnd);

  let prefix = '';
  if (before.length > 0) {
    if (before.endsWith('\n\n')) prefix = '';
    else if (before.endsWith('\n')) prefix = '\n';
    else prefix = '\n\n';
  }

  let suffix = '\n\n';
  if (after.length > 0) {
    if (after.startsWith('\n\n')) suffix = '';
    else if (after.startsWith('\n')) suffix = '\n';
    else suffix = '\n\n';
  }

  const insertion = `${prefix}${token}${suffix}`;
  return {
    content: before + insertion + after,
    caret: before.length + prefix.length + token.length + suffix.length,
  };
}

/** 把某个媒体标记从正文里拿掉，并收拢多余空行。 */
export function removeMediaTokenFromContent(content: string, token: string): string {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const next = content.replace(new RegExp(`[ \\t]*\\n?[ \\t]*${escaped}[ \\t]*\\n?`, 'g'), '\n');
  return next.replace(/\n{3,}/g, '\n\n');
}

/** 删除某个媒体草稿时，同时移除它的标记，并把后面的同类标记序号减一。 */
export function stripMediaAndRenumber(
  content: string,
  media: MediaItem[],
  removed: MediaItem,
): string {
  const pool = kindPool(media, removed.media_type);
  const removedIndex = pool.findIndex((entry) => entry.object_key === removed.object_key);
  if (removedIndex < 0) return content;

  const removedNo = removedIndex + 1;
  const removedToken = removed.media_type === 'image' ? `【图${removedNo}】` : `【视频${removedNo}】`;
  let next = removeMediaTokenFromContent(content, removedToken);

  if (removed.media_type === 'image') {
    next = next.replace(/【图(\d+)】/g, (match, digits: string) => {
      const n = Number(digits);
      return n > removedNo ? `【图${n - 1}】` : match;
    });
  }
  return next;
}

/** 把正文解析成「文字块 + 媒体块」序列；未知或失效的标记按普通文字保留。 */
export function parseRichContent(content: string, media: MediaItem[]): ParsedRichContent {
  const images = kindPool(media, 'image');
  const videos = kindPool(media, 'video');
  const blocks: RichBlock[] = [];
  const inlineKeys = new Set<string>();

  const pushText = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    blocks.push({ kind: 'text', key: `text-${blocks.length}`, text });
  };

  const pattern = new RegExp(MEDIA_TOKEN_RE.source, 'g');
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(content)) !== null) {
    const label = match[1];
    const ordinal = Number(match[2]);
    const pool = label === '图' ? images : videos;
    const item = pool[ordinal - 1];
    if (!item || !item.url) continue;

    pushText(content.slice(lastIndex, match.index));
    blocks.push({
      kind: 'media',
      key: `media-${match.index}-${item.object_key}`,
      item,
      token: match[0],
    });
    inlineKeys.add(item.object_key);
    lastIndex = match.index + match[0].length;
  }
  pushText(content.slice(lastIndex));

  const remaining = media.filter((item) => item.url && !inlineKeys.has(item.object_key));
  return {
    blocks,
    remaining,
    inlineKeys,
    hasInline: blocks.some((block) => block.kind === 'media'),
  };
}
import { useMemo, type ReactNode } from 'react';
import { cx } from '../utils';

/**
 * 安全 Markdown 渲染组件：
 * - 全部由 React 元素渲染，文本自动转义，不使用 dangerouslySetInnerHTML；
 * - 不解析 HTML，脚本标签等原样作为普通文本显示；
 * - 链接 / 图片 URL 走协议白名单，非法协议按纯文本渲染。
 */

const LINK_PROTOCOLS = ['http:', 'https:', 'mailto:'];
const IMAGE_PROTOCOLS = ['http:', 'https:'];

type InlineNode =
  | { kind: 'text'; value: string }
  | { kind: 'code'; value: string }
  | { kind: 'image'; alt: string; src: string }
  | { kind: 'link'; href: string; children: InlineNode[] }
  | { kind: 'bold'; children: InlineNode[] }
  | { kind: 'italic'; children: InlineNode[] }
  | { kind: 'strike'; children: InlineNode[] };

type EmphKind = 'bold' | 'italic' | 'strike';

const EMPHASIS: Array<{ delim: string; kind: EmphKind }> = [
  { delim: '***', kind: 'bold' },
  { delim: '**', kind: 'bold' },
  { delim: '__', kind: 'bold' },
  { delim: '~~', kind: 'strike' },
  { delim: '*', kind: 'italic' },
  { delim: '_', kind: 'italic' },
];

function safeUrl(raw: string, allowed: string[]): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (!allowed.includes(parsed.protocol)) return null;
  return trimmed;
}

/** 解析强调标记（粗体 / 斜体 / 删除线），未闭合的标记按纯文本兜底。 */
function parseEmphasis(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let rest = text;
  while (rest.length > 0) {
    let bestIdx = -1;
    let bestDelim = '';
    for (const e of EMPHASIS) {
      const idx = rest.indexOf(e.delim);
      if (idx >= 0 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
        bestDelim = e.delim;
      }
    }
    if (bestIdx === -1) {
      nodes.push({ kind: 'text', value: rest });
      break;
    }
    if (bestIdx > 0) nodes.push({ kind: 'text', value: rest.slice(0, bestIdx) });
    const after = rest.slice(bestIdx + bestDelim.length);
    const closeIdx = after.indexOf(bestDelim);
    if (closeIdx === -1) {
      // 未闭合：把起始标记当普通文本，继续向后扫描
      nodes.push({ kind: 'text', value: bestDelim });
      rest = after;
      continue;
    }
    const inner = after.slice(0, closeIdx);
    const meta = EMPHASIS.find((e) => e.delim === bestDelim);
    if (bestDelim === '***') {
      nodes.push({
        kind: 'bold',
        children: [{ kind: 'italic', children: parseEmphasis(inner) }],
      });
    } else if (meta) {
      nodes.push({ kind: meta.kind, children: parseEmphasis(inner) });
    }
    rest = after.slice(closeIdx + bestDelim.length);
  }
  return nodes;
}

const IMG_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/;
const LINK_RE = /\[([^\]]*)\]\(([^)\s]+)\)/;

interface RichMatch {
  index: number;
  raw: string;
  kind: 'image' | 'link';
  alt: string;
  url: string;
}

/** 解析纯文本片段中的图片 / 链接，其余交给强调解析。 */
function parseRichPlain(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let rest = text;
  while (rest.length > 0) {
    const img = IMG_RE.exec(rest);
    const link = LINK_RE.exec(rest);
    let match: RichMatch | null = null;
    if (img && (!link || img.index <= link.index)) {
      match = { index: img.index, raw: img[0], kind: 'image', alt: img[1], url: img[2] };
    } else if (link) {
      match = { index: link.index, raw: link[0], kind: 'link', alt: link[1], url: link[2] };
    }
    if (!match) {
      nodes.push(...parseEmphasis(rest));
      break;
    }
    if (match.index > 0) nodes.push(...parseEmphasis(rest.slice(0, match.index)));
    if (match.kind === 'image') {
      const src = safeUrl(match.url, IMAGE_PROTOCOLS);
      if (src) {
        nodes.push({ kind: 'image', alt: match.alt, src });
      } else {
        nodes.push({ kind: 'text', value: `![${match.alt}](${match.url})` });
      }
    } else {
      const href = safeUrl(match.url, LINK_PROTOCOLS);
      if (href) {
        nodes.push({ kind: 'link', href, children: parseRichPlain(match.alt) });
      } else {
        nodes.push({ kind: 'text', value: `[${match.alt}](${match.url})` });
      }
    }
    rest = rest.slice(match.index + match.raw.length);
  }
  return nodes;
}

/** 提取行内代码，代码内部不再解析 markdown。 */
function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  const codeRe = /`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = codeRe.exec(text)) !== null) {
    if (m.index > last) nodes.push(...parseRichPlain(text.slice(last, m.index)));
    nodes.push({ kind: 'code', value: m[1] });
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(...parseRichPlain(text.slice(last)));
  return nodes;
}

function renderInline(nodes: InlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (node.kind) {
      case 'text':
        return <span key={key}>{node.value}</span>;
      case 'code':
        return (
          <code key={key} className="md-code">
            {node.value}
          </code>
        );
      case 'image':
        return (
          <img
            key={key}
            src={node.src}
            alt={node.alt || '通知图片'}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="md-img"
          />
        );
      case 'link':
        return (
          <a key={key} href={node.href} target="_blank" rel="noopener noreferrer nofollow">
            {renderInline(node.children, key)}
          </a>
        );
      case 'bold':
        return <strong key={key}>{renderInline(node.children, key)}</strong>;
      case 'italic':
        return <em key={key}>{renderInline(node.children, key)}</em>;
      case 'strike':
        return <del key={key}>{renderInline(node.children, key)}</del>;
      default:
        return null;
    }
  });
}

const FENCE_RE = /^\s*```(\s*[\w-]*)\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const DIVIDER_RE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const BLOCKQUOTE_RE = /^\s*>/;
const LIST_RE = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;

function renderParagraph(lines: string[], keyPrefix: string): ReactNode {
  const parts: ReactNode[] = [];
  lines.forEach((line, i) => {
    if (i > 0) parts.push(<br key={`${keyPrefix}-br-${i}`} />);
    parts.push(...renderInline(parseInline(line), `${keyPrefix}-l${i}`));
  });
  return <>{parts}</>;
}

/** 按行解析块级结构：标题 / 引用 / 列表 / 分隔线 / 代码块 / 段落。 */
function renderBlocks(content: string): ReactNode[] {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i += 1;
      continue;
    }

    // 围栏代码块
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1; // 跳过闭合围栏
      blocks.push(
        <pre key={key} className="md-code-block">
          <code>{buf.join('\n')}</code>
        </pre>,
      );
      key += 1;
      continue;
    }

    // 标题
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      blocks.push(
        <Tag key={key} className="md-heading">
          {renderInline(parseInline(heading[2]), `h-${key}`)}
        </Tag>,
      );
      key += 1;
      i += 1;
      continue;
    }

    // 分隔线
    if (DIVIDER_RE.test(line)) {
      blocks.push(<hr key={key} className="md-divider" />);
      key += 1;
      i += 1;
      continue;
    }

    // 引用（连续多行合并为一个 blockquote）
    if (BLOCKQUOTE_RE.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && BLOCKQUOTE_RE.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote key={key} className="md-quote">
          {renderBlocks(buf.join('\n'))}
        </blockquote>,
      );
      key += 1;
      continue;
    }

    // 列表
    const list = LIST_RE.exec(line);
    if (list) {
      const ordered = /^\d+\.$/.test(list[2]);
      const items: string[] = [list[3]];
      i += 1;
      while (i < lines.length) {
        const next = LIST_RE.exec(lines[i]);
        if (!next) break;
        items.push(next[3]);
        i += 1;
      }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag key={key} className="md-list">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(parseInline(item), `li-${key}-${idx}`)}</li>
          ))}
        </Tag>,
      );
      key += 1;
      continue;
    }

    // 段落：收集连续的普通行
    const buf: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const l = lines[i];
      if (l.trim() === '') break;
      if (
        FENCE_RE.test(l) ||
        HEADING_RE.test(l) ||
        BLOCKQUOTE_RE.test(l) ||
        DIVIDER_RE.test(l) ||
        LIST_RE.test(l)
      ) {
        break;
      }
      buf.push(l);
      i += 1;
    }
    blocks.push(
      <p key={key} className="md-paragraph">
        {renderParagraph(buf, `p-${key}`)}
      </p>,
    );
    key += 1;
  }

  return blocks;
}

export function MarkdownView({ content, className }: { content: string; className?: string }) {
  const blocks = useMemo(() => renderBlocks(content ?? ''), [content]);
  return <div className={cx('md-view', className)}>{blocks}</div>;
}

/** 去掉各类 Markdown 标记，折叠空白，用于列表纯文本摘要。 */
export function markdownToPlainText(content: string): string {
  if (!content) return '';
  let text = content;
  // 围栏代码块：保留内部文本，去掉围栏
  text = text.replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1');
  // 标题 / 引用 / 列表标记
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '');
  // 图片 / 链接：保留 alt 与链接文本
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  // 强调标记与行内代码反引号
  text = text.replace(/(\*\*|__|\*|_|~~)/g, '');
  text = text.replace(/`/g, '');
  // 分隔线
  text = text.replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '');
  return text.replace(/\s+/g, ' ').trim();
}

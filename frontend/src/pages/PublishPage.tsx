import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Eye,
  Hash,
  Heart,
  ImagePlus,
  Lightbulb,
  Loader2,
  MessageCircle,
  Plus,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { api, uploadFileToOss } from '../api';
import { Avatar } from '../components/Brand';
import { MediaGrid } from '../components/MediaGrid';
import { RichContent } from '../components/RichContent';
import { FALLBACK_CATEGORIES } from '../constants';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  insertMediaToken,
  mediaOrdinalLabel,
  mediaToken,
  parseRichContent,
  plainContentLength,
  removeMediaTokenFromContent,
  stripMediaAndRenumber,
  stripMediaTokens,
} from '../richContent';
import type { Category, MediaItem, Meta, UploadConfig, UploadDraft } from '../types';
import { cx, excerptOf, getErrorMessage } from '../utils';

const MAX_TAGS = 4;
const MAX_TAG_LENGTH = 12;

function cleanTag(raw: string) {
  return raw.trim().replace(/^#+/, '').trim();
}

function mergeTagValues(base: string[], raw: string) {
  const result = [...base];
  let tooLong = false;
  let overflow = false;
  raw
    .replace(/，/g, ',')
    .split(/[,\s]+/)
    .map(cleanTag)
    .filter(Boolean)
    .forEach((tag) => {
      if (tag.length > MAX_TAG_LENGTH) {
        tooLong = true;
        return;
      }
      if (result.includes(tag)) return;
      if (result.length >= MAX_TAGS) {
        overflow = true;
        return;
      }
      result.push(tag);
    });
  return { result, tooLong, overflow };
}

export function PublishPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [meta, setMeta] = useState<Meta | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const [uploadConfig, setUploadConfig] = useState<UploadConfig | null>(null);
  const [media, setMedia] = useState<UploadDraft[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ name: string; percent: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);
  const previewUrlsRef = useRef<string[]>([]);
  const [caretRequest, setCaretRequest] = useState<{ pos: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.meta
      .get()
      .then((res) => {
        if (!cancelled) setMeta(res);
      })
      .catch(() => undefined);
    api.uploads
      .config()
      .then((res) => {
        if (!cancelled) setUploadConfig(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  useEffect(() => {
    if (!caretRequest) return;
    const el = textareaRef.current;
    if (!el) return;
    const pos = Math.min(caretRequest.pos, el.value.length);
    el.focus();
    el.setSelectionRange(pos, pos);
    selectionRef.current = { start: pos, end: pos };
  }, [caretRequest]);

  const rememberSelection = () => {
    const el = textareaRef.current;
    if (el) selectionRef.current = { start: el.selectionStart, end: el.selectionEnd };
  };

  const categories: Category[] = meta?.categories || FALLBACK_CATEGORIES;
  const selectedCategory = categories.find((item) => item.key === category);
  const previewTags = useMemo(() => mergeTagValues(tags, tagInput).result, [tags, tagInput]);
  const plainLength = plainContentLength(content);

  const previewMedia = useMemo<MediaItem[]>(
    () =>
      media.map((item) => ({
        object_key: item.object_key,
        media_type: item.media_type,
        mime_type: item.mime_type,
        size_bytes: item.size_bytes,
        original_name: item.original_name,
        url: item.preview_url,
      })),
    [media],
  );
  const parsedPreview = useMemo(
    () => parseRichContent(content, previewMedia),
    [content, previewMedia],
  );
  const imageCount = media.filter((item) => item.media_type === 'image').length;
  const videoCount = media.filter((item) => item.media_type === 'video').length;

  // 把正文里的【图1】/【视频1】包成高亮片段：镜像层垫在 textarea 下方，只负责画标记底色，
  // 文字本身仍由 textarea 渲染，这样中文输入法、光标和选区都不受影响。
  const highlightNodes = useMemo<ReactNode[]>(() => {
    const nodes: ReactNode[] = [];
    const pattern = /【(?:图|视频)\d+】/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content)) !== null) {
      if (match.index > lastIndex) nodes.push(content.slice(lastIndex, match.index));
      nodes.push(
        <span className="composer-token-mark" key={`${match.index}-${match[0]}`}>
          {match[0]}
        </span>,
      );
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < content.length) nodes.push(content.slice(lastIndex));
    return nodes;
  }, [content]);

  // 正文输入框随内容自动长高，手机上不再出现“框里再套一层滚动条”。
  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    const mirror = mirrorRef.current;
    if (mirror) {
      mirror.style.width = `${el.clientWidth}px`;
      mirror.scrollTop = el.scrollTop;
    }
  }, []);

  useLayoutEffect(() => {
    resizeTextarea();
  }, [content, resizeTextarea]);

  useEffect(() => {
    const onResize = () => resizeTextarea();
    window.addEventListener('resize', onResize);
    const el = textareaRef.current;
    let observer: ResizeObserver | undefined;
    let lastWidth = el?.clientWidth ?? 0;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (el.clientWidth !== lastWidth) {
          lastWidth = el.clientWidth;
          resizeTextarea();
        }
      });
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [resizeTextarea]);

  const scrollToPreview = () => {
    previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const commitTagInput = () => {
    if (!tagInput.trim()) return;
    const { result, tooLong, overflow } = mergeTagValues(tags, tagInput);
    if (tooLong) toast(`单个标签最多 ${MAX_TAG_LENGTH} 个字符`, 'info');
    if (overflow) toast(`最多添加 ${MAX_TAGS} 个标签`, 'info');
    setTags(result);
    setTagInput('');
  };

  const handleTagKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault();
      commitTagInput();
    } else if (event.key === 'Backspace' && !tagInput && tags.length > 0) {
      setTags((prev) => prev.slice(0, -1));
    }
  };

  const removeTag = (tag: string) => {
    setTags((prev) => prev.filter((item) => item !== tag));
  };

  const addQuickTag = (tag: string) => {
    const { result, tooLong, overflow } = mergeTagValues(tags, tag);
    if (tooLong) toast(`单个标签最多 ${MAX_TAG_LENGTH} 个字符`, 'info');
    if (overflow) toast(`最多添加 ${MAX_TAGS} 个标签`, 'info');
    setTags(result);
  };

  const removeMedia = (objectKey: string) => {
    const target = media.find((item) => item.object_key === objectKey);
    if (!target) return;
    URL.revokeObjectURL(target.preview_url);
    previewUrlsRef.current = previewUrlsRef.current.filter((url) => url !== target.preview_url);
    setContent((prevContent) => stripMediaAndRenumber(prevContent, media, target));
    setMedia((prev) => prev.filter((item) => item.object_key !== objectKey));
  };

  const toggleInlineMedia = (item: UploadDraft, token: string) => {
    if (!token) return;
    if (content.includes(token)) {
      setContent((prev) => removeMediaTokenFromContent(prev, token));
      toast(`${token} 已移出正文，会附在正文末尾展示`, 'info');
      return;
    }
    const selection = selectionRef.current || { start: content.length, end: content.length };
    const { content: nextContent, caret } = insertMediaToken(content, token, selection.start, selection.end);
    setContent(nextContent);
    if (errors.content && plainContentLength(nextContent) >= 20) {
      setErrors((prev) => ({ ...prev, content: '' }));
    }
    setCaretRequest({ pos: caret });
    toast(`${token} 已插入正文光标处`, 'info');
  };

  const handleFileSelect = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!uploadConfig?.enabled) {
      toast('图片/视频上传暂未开启', 'info');
      return;
    }
    if (uploading) return;

    const nextMedia = [...media];
    const countOf = (kind: 'image' | 'video', list: UploadDraft[]) =>
      list.filter((item) => item.media_type === kind).length;

    setUploading(true);
    try {
      for (const file of files) {
        const isImage = uploadConfig.accept.image.includes(file.type);
        const isVideo = uploadConfig.accept.video.includes(file.type);
        if (!isImage && !isVideo) {
          toast(`不支持的文件类型：${file.name}`, 'error');
          continue;
        }
        const kind: 'image' | 'video' = isImage ? 'image' : 'video';
        if (kind === 'image' && countOf('image', nextMedia) >= uploadConfig.max_images) {
          toast(`最多上传 ${uploadConfig.max_images} 张图片`, 'info');
          continue;
        }
        if (kind === 'video' && countOf('video', nextMedia) >= uploadConfig.max_videos) {
          toast(`最多上传 ${uploadConfig.max_videos} 个视频`, 'info');
          continue;
        }
        const maxMb = kind === 'image' ? uploadConfig.max_image_mb : uploadConfig.max_video_mb;
        if (file.size > maxMb * 1024 * 1024) {
          toast(`${file.name} 超过 ${maxMb}MB 限制`, 'error');
          continue;
        }
        if (file.size <= 0) {
          toast(`${file.name} 是空文件`, 'error');
          continue;
        }

        setUploadProgress({ name: file.name, percent: 0 });
        try {
          const presign = await api.uploads.presign({
            filename: file.name,
            content_type: file.type,
            size_bytes: file.size,
            media_type: kind,
          });
          await uploadFileToOss(
            presign.upload_url,
            presign.method,
            presign.headers,
            file,
            (percent) => setUploadProgress({ name: file.name, percent }),
          );
          const previewUrl = URL.createObjectURL(file);
          previewUrlsRef.current.push(previewUrl);
          nextMedia.push({
            object_key: presign.object_key,
            media_type: kind,
            mime_type: presign.mime_type,
            size_bytes: file.size,
            original_name: file.name,
            preview_url: previewUrl,
          });
          setMedia([...nextMedia]);
        } catch (err) {
          toast(`${file.name}：${getErrorMessage(err, '上传失败，请重试')}`, 'error');
          break;
        }
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleSubmit = async () => {
    if (!user || submitting) return;
    if (uploading) {
      toast('附件还在上传中，稍等几秒再发布', 'info');
      return;
    }
    const { result: finalTags, tooLong, overflow } = mergeTagValues(tags, tagInput);
    if (tooLong) {
      toast(`单个标签最多 ${MAX_TAG_LENGTH} 个字符`, 'error');
      return;
    }
    if (overflow) {
      toast(`最多添加 ${MAX_TAGS} 个标签`, 'error');
      return;
    }
    setTags(finalTags);
    setTagInput('');

    const nextErrors: Record<string, string> = {};
    if (title.trim().length < 4 || title.trim().length > 80) {
      nextErrors.title = '标题长度需为 4-80 个字符';
    }
    if (!category) {
      nextErrors.category = '请选择一个瓜田分区';
    }
    if (plainLength < 20 || plainLength > 5000) {
      nextErrors.content = '正文长度需为 20-5000 个字符';
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      toast(nextErrors.title || nextErrors.category || nextErrors.content, 'info');
      requestAnimationFrame(() => {
        if (nextErrors.title) {
          const el = document.getElementById('publish-title');
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          (el as HTMLInputElement | null)?.focus({ preventScroll: true });
        } else if (nextErrors.category) {
          document
            .getElementById('publish-category')
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          textareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          textareaRef.current?.focus({ preventScroll: true });
        }
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.posts.create({
        title: title.trim(),
        content: content.trim(),
        category,
        tags: finalTags,
        media: media.map((item) => ({
          object_key: item.object_key,
          media_type: item.media_type,
          mime_type: item.mime_type,
          size_bytes: item.size_bytes,
          original_name: item.original_name,
        })),
      });
      toast('新瓜已经端上桌啦');
      navigate(`/post/${res.post.id}`);
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="publish-page">
      <div className="publish-head">
        <div>
          <span className="eyebrow-label">
            <Sparkles size={15} />
            FRESH MELON
          </span>
          <h1>切个新瓜</h1>
          <p>把最近听到、遇到的有趣故事讲给大家听。真实姓名和联系方式记得打个码。</p>
        </div>
        <Link to="/" className="btn btn-soft btn-small">
          <ArrowLeft size={16} />
          回瓜田
        </Link>
      </div>

      <div className="publish-grid">
        <div className="publish-form-card">
          <div className="form-section">
            <div className="form-label-row">
              <label htmlFor="publish-title">瓜的标题</label>
              <span className={cx(title.length > 76 && 'near-limit')}>{title.length}/80</span>
            </div>
            <input
              id="publish-title"
              className={cx('text-input text-input-title', errors.title && 'has-error')}
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                if (errors.title) setErrors((prev) => ({ ...prev, title: '' }));
              }}
              placeholder="一句话勾起好奇心，比如：合租室友每晚对着空气说晚安…"
              maxLength={80}
            />
            {errors.title && <span className="field-error">{errors.title}</span>}
          </div>

          <div className="form-section">
            <div className="form-label-row">
              <span className="form-label">放进哪个分区？</span>
              {errors.category ? (
                <span className="field-error">{errors.category}</span>
              ) : (
                <span className="category-picked-hint">
                  {selectedCategory ? `${selectedCategory.emoji} ${selectedCategory.label}` : '滑一滑选分区'}
                </span>
              )}
            </div>
            <div className="category-choice-grid" id="publish-category">
              {categories.map((cat) => (
                <button
                  type="button"
                  key={cat.key}
                  className={cx('category-choice', category === cat.key && 'selected')}
                  style={{ '--cat-color': cat.color } as CSSProperties}
                  onClick={() => {
                    setCategory(cat.key);
                    if (errors.category) setErrors((prev) => ({ ...prev, category: '' }));
                  }}
                >
                  <span className="category-choice-emoji" aria-hidden="true">
                    {cat.emoji}
                  </span>
                  <span className="category-choice-text">
                    <strong>{cat.label}</strong>
                    <small>{cat.desc}</small>
                  </span>
                  <span className="category-choice-check" aria-hidden="true">
                    {category === cat.key ? <Check size={14} /> : null}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="form-section">
            <div className="form-label-row">
              <span className="form-label-group">
                <label htmlFor="publish-content">故事正文</label>
                <small className="form-label-optional">支持图文混排</small>
              </span>
              <span className={cx(plainLength > 4800 && 'near-limit')}>{plainLength}/5000</span>
            </div>

            <div className={cx('content-composer', errors.content && 'has-error')}>
              <div className="composer-input-wrap">
                <div className="composer-mirror" aria-hidden="true" ref={mirrorRef}>
                  {highlightNodes}
                  {'\u200B'}
                </div>
                <textarea
                  id="publish-content"
                  ref={textareaRef}
                  className="text-input text-input-content"
                  value={content}
                  onChange={(event) => {
                    const next = event.target.value;
                    setContent(next);
                    selectionRef.current = {
                      start: event.target.selectionStart,
                      end: event.target.selectionEnd,
                    };
                    if (errors.content && plainContentLength(next) >= 20) {
                      setErrors((prev) => ({ ...prev, content: '' }));
                    }
                  }}
                  onScroll={(event) => {
                    if (mirrorRef.current) mirrorRef.current.scrollTop = event.currentTarget.scrollTop;
                  }}
                  onSelect={rememberSelection}
                  onClick={rememberSelection}
                  onKeyUp={rememberSelection}
                  onBlur={rememberSelection}
                  placeholder={`发生了什么？后来怎么样了？\n\n试着写清楚起因、经过和那个让人“啊？”的瞬间。\n\n比如：\n“我搬进这套两居室的第一个星期，就发现室友有个怪习惯……”`}
                  rows={6}
                />
              </div>

              {uploadConfig?.enabled ? (
                <div className="composer-media">
                  <div className="composer-media-bar">
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="visually-hidden"
                      accept={[...uploadConfig.accept.image, ...uploadConfig.accept.video].join(',')}
                      multiple
                      onChange={(event) => void handleFileSelect(event.target.files)}
                    />
                    <button
                      type="button"
                      className="media-upload-btn"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading || submitting}
                    >
                      {uploading ? (
                        <Loader2 size={17} className="spin" />
                      ) : (
                        <ImagePlus size={17} />
                      )}
                      {uploading ? '正在上传到云存储…' : '添加图片或视频'}
                    </button>
                    <span className="composer-media-count">
                      {imageCount} 图 · {videoCount} 视频
                    </span>
                  </div>

                  {uploadProgress && (
                    <div className="upload-progress" aria-live="polite">
                      <div className="upload-progress-track">
                        <div
                          className="upload-progress-bar"
                          style={{ width: `${uploadProgress.percent}%` }}
                        />
                      </div>
                      <span className="upload-progress-text">
                        {uploadProgress.name} · {uploadProgress.percent}%
                      </span>
                    </div>
                  )}

                  {media.length > 0 && (
                    <div className="media-draft-grid">
                      {media.map((item) => {
                        const token = mediaToken(item, media);
                        const isInline = Boolean(token) && content.includes(token);
                        return (
                          <div className="media-draft-card" key={item.object_key}>
                            <div className="media-draft-item">
                              {item.media_type === 'image' ? (
                                <img src={item.preview_url} alt={item.original_name} />
                              ) : (
                                <video
                                  src={item.preview_url}
                                  muted
                                  playsInline
                                  preload="metadata"
                                />
                              )}
                              <span className="media-draft-kind">
                                {mediaOrdinalLabel(item, media)}
                              </span>
                              <button
                                type="button"
                                className="media-draft-remove"
                                onClick={() => removeMedia(item.object_key)}
                                aria-label={`移除 ${item.original_name}`}
                              >
                                <X size={14} />
                              </button>
                            </div>
                            <button
                              type="button"
                              className={cx('media-draft-insert', isInline && 'active')}
                              onClick={() => toggleInlineMedia(item, token)}
                              aria-pressed={isInline}
                              title={
                                isInline
                                  ? `点击把 ${token} 从正文中移除`
                                  : `把 ${token} 插入正文光标处`
                              }
                            >
                              {isInline ? <Check size={13} /> : <Plus size={13} />}
                              {isInline ? '已在正文中' : '插入正文'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <p className="form-hint">
                    最多 {uploadConfig.max_images} 图（单张 ≤ {uploadConfig.max_image_mb}MB）+{' '}
                    {uploadConfig.max_videos} 视频（≤ {uploadConfig.max_video_mb}MB），支持 JPG / PNG / WebP
                    / GIF / MP4 / WebM。点「插入正文」把【图1】放到光标所在段落，未插入的附在文末；附件直传阿里云 OSS。
                  </p>
                </div>
              ) : (
                <div className="composer-media">
                  <p className="form-hint">图片/视频上传暂未开启，当前仅支持文字发瓜。</p>
                </div>
              )}
            </div>
            {errors.content && <span className="field-error">{errors.content}</span>}
          </div>

          <div className="form-section">
            <div className="form-label-row">
              <label htmlFor="publish-tags">标签</label>
              <span>{tags.length}/{MAX_TAGS}</span>
            </div>
            <div className="tag-input-wrap">
              <Hash size={17} aria-hidden="true" />
              <div className="tag-input-inner">
                {tags.map((tag) => (
                  <span className="tag-edit-chip" key={tag}>
                    #{tag}
                    <button
                      type="button"
                      onClick={() => removeTag(tag)}
                      aria-label={`移除标签 ${tag}`}
                    >
                      <X size={13} />
                    </button>
                  </span>
                ))}
                <input
                  id="publish-tags"
                  value={tagInput}
                  onChange={(event) => setTagInput(event.target.value)}
                  onKeyDown={handleTagKeyDown}
                  onBlur={commitTagInput}
                  placeholder={tags.length === 0 ? '输入标签后按回车，最多 4 个' : '继续添加…'}
                  disabled={tags.length >= MAX_TAGS && !tagInput}
                />
              </div>
            </div>
            <p className="form-hint">用回车或逗号分隔，例如“合租奇遇”“反转”。标签会帮瓜友更快找到你的故事。</p>
          </div>

          <div className="form-warning">
            <Lightbulb size={17} />
            <p>
              请勿发布真实姓名、电话、住址或未经证实的指控。故事可以精彩，但别让现实里的人受伤。
            </p>
          </div>

          <div className="publish-submit-row">
            <Link to="/" className="btn btn-soft">
              再想想
            </Link>
            <button
              type="button"
              className="btn btn-primary btn-publish-submit"
              onClick={handleSubmit}
              disabled={submitting || uploading}
            >
              <Send size={17} />
              {uploading ? '附件上传中…' : submitting ? '正在端上桌…' : '发布新瓜'}
            </button>
          </div>
        </div>

        <aside className="publish-side" ref={previewRef}>
          <div className="publish-preview-wrap">
            <div className="preview-label">
              <Eye size={16} />
              实时预览
            </div>
            <div className="post-card preview-card">
              <header className="post-card-head">
                <div className="author-line">
                  <Avatar
                    name={user?.username || '瓜友'}
                    color={user?.avatar_color || '#1F6D52'}
                    size={40}
                  />
                  <span className="author-meta">
                    <span className="author-name">{user?.username || '瓜友'}</span>
                    <span className="author-sub">刚刚</span>
                  </span>
                </div>
                {selectedCategory ? (
                  <span
                    className="category-pill"
                    style={{
                      backgroundColor: `${selectedCategory.color}18`,
                      color: selectedCategory.color,
                    }}
                  >
                    <span>{selectedCategory.emoji}</span>
                    {selectedCategory.label}
                  </span>
                ) : (
                  <span className="category-pill preview-placeholder-pill">选择分区</span>
                )}
              </header>
              <h2 className={cx('post-title', !title.trim() && 'preview-placeholder')}>
                {title.trim() || '在这里写下你的瓜标题…'}
              </h2>
              {parsedPreview.hasInline ? (
                <RichContent content={content} media={previewMedia} variant="preview" />
              ) : (
                <>
                  <p
                    className={cx(
                      'post-excerpt',
                      !stripMediaTokens(content).trim() && 'preview-placeholder',
                    )}
                  >
                    {stripMediaTokens(content).trim()
                      ? excerptOf(content, 160)
                      : '正文预览会出现在这里。可以先讲清楚发生了什么，再留一个让人想继续看下去的反转…'}
                  </p>
                  {media.length > 0 && <MediaGrid media={previewMedia} variant="preview" />}
                </>
              )}
              {previewTags.length > 0 && (
                <div className="tag-row">
                  {previewTags.map((tag) => (
                    <span key={tag} className="tag-chip">
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
              <div className="preview-footer">
                <span>
                  <Heart size={16} /> 赞
                </span>
                <span>
                  <MessageCircle size={16} /> 评论
                </span>
                <span className="preview-views">刚刚出炉</span>
              </div>
            </div>
            <p className="preview-note">发布后，所有瓜友都能在广场看到这颗瓜。</p>
          </div>

          <div className="rail-card publish-tips">
            <div className="rail-card-head">
              <h3>
                <Lightbulb size={17} />
                发瓜小贴士
              </h3>
            </div>
            <ul>
              <li>标题留个钩子，但别做夸张标题党。</li>
              <li>正文写清起因、经过和反转，读起来更香。</li>
              <li>配图最多 9 张、视频最多 1 个，图文搭配更下瓜。</li>
              <li>真实姓名、电话、公司全名记得打码。</li>
              <li>最多 4 个标签，方便瓜友顺着找到你。</li>
            </ul>
            {meta && meta.hot_tags.length > 0 && (
              <>
                <div className="rail-divider" />
                <span className="rail-label">大家都在用</span>
                <div className="hot-tag-cloud">
                  {meta.hot_tags.slice(0, 8).map((tag) => (
                    <button
                      type="button"
                      key={tag.name}
                      className={cx('mini-tag', tags.includes(tag.name) && 'active')}
                      onClick={() => addQuickTag(tag.name)}
                    >
                      #{tag.name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      <div className="publish-mobile-bar">
        <button type="button" className="publish-mobile-preview" onClick={scrollToPreview}>
          <Eye size={16} />
          预览
        </button>
        <button
          type="button"
          className="btn btn-primary publish-mobile-submit"
          onClick={handleSubmit}
          disabled={submitting || uploading}
        >
          <Send size={16} />
          {uploading ? '附件上传中…' : submitting ? '正在端上桌…' : '发布新瓜'}
        </button>
      </div>
    </div>
  );
}
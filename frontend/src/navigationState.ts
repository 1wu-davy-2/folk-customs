import type { Meta, Post, SuggestedUser } from './types';

const FEED_CACHE_KEY = 'guatian.feedCache.v1';
const FEED_NAV_KEY = 'guatian.feedNavIds.v1';
const SCROLL_KEY = 'guatian.scrollPositions.v1';

const MAX_SCROLL_ENTRIES = 50;
/** 缓存新鲜度阈值：60 秒内的缓存跳过初始请求，过期则后台静默刷新 */
export const FEED_FRESH_MS = 60 * 1000;

export interface FeedCache {
  posts: Post[];
  total: number;
  page: number;
  hasMore: boolean;
  hotPosts: Post[];
  meta: Meta | null;
  suggestions: SuggestedUser[];
  savedAt: number;
}

function readStore<T>(key: string): T | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeStore(key: string, value: unknown): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // sessionStorage 容量超限等异常忽略，模块级内存缓存仍然生效
  }
}

/** 首页 feed 缓存键：区分排序 / 分区 / 关键词 / 登录用户（游客用 guest） */
export function feedCacheKey(parts: {
  sort: string;
  category: string;
  q: string;
  userId: string;
}): string {
  return [parts.sort, parts.category, parts.q, parts.userId].join('|');
}

// ============ 首页 feed 缓存（模块级 + sessionStorage 持久化） ============

const persistedFeed = readStore<Record<string, FeedCache>>(FEED_CACHE_KEY) ?? {};
const feedCacheMap = new Map<string, FeedCache>(Object.entries(persistedFeed));

function persistFeedMap(): void {
  writeStore(FEED_CACHE_KEY, Object.fromEntries(feedCacheMap));
}

export function getFeedCache(key: string): FeedCache | null {
  return feedCacheMap.get(key) ?? null;
}

export function setFeedCache(key: string, value: FeedCache): void {
  feedCacheMap.set(key, value);
  persistFeedMap();
}

export function isFeedFresh(cache: FeedCache): boolean {
  return Date.now() - cache.savedAt < FEED_FRESH_MS;
}

// ============ 当前 feed 的有序帖子 id 列表（详情页上一个/下一个用） ============

let navIds: number[] = readStore<number[]>(FEED_NAV_KEY) ?? [];

export function getFeedNavList(): number[] {
  return navIds;
}

export function setFeedNavList(ids: number[]): void {
  navIds = ids;
  writeStore(FEED_NAV_KEY, ids);
}

// ============ 各 location.key 的滚动位置记录 ============

type ScrollMap = Record<string, number>;

function readScrollMap(): ScrollMap {
  return readStore<ScrollMap>(SCROLL_KEY) ?? {};
}

/** 记录某个路由条目离开时的滚动位置，只保留最近 MAX_SCROLL_ENTRIES 条 */
export function saveScrollPosition(key: string, y: number): void {
  if (!key) return;
  const map = readScrollMap();
  // 先删后写，让最近更新的条目排到末尾，避免被容量裁剪提前淘汰
  delete map[key];
  map[key] = Math.max(0, Math.round(y));
  const entries = Object.entries(map).slice(-MAX_SCROLL_ENTRIES);
  writeStore(SCROLL_KEY, Object.fromEntries(entries));
}

export function readScrollPosition(key: string): number | null {
  if (!key) return null;
  const map = readScrollMap();
  const value = map[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

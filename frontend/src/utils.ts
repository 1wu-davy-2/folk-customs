import { ApiError } from './api';
import { stripMediaTokens } from './richContent';

export const AVATAR_COLORS = [
  '#E4573C',
  '#1F6D52',
  '#C58B22',
  '#67558F',
  '#2F64A8',
  '#C15E70',
  '#7A6247',
  '#3F3A4C',
];

export function cx(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function formatRelativeTime(iso: string | undefined | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const time = date.getTime();
  if (Number.isNaN(time)) return '';
  const diff = Date.now() - time;
  if (diff < 60 * 1000) return '刚刚';
  const minutes = Math.floor(diff / (60 * 1000));
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  const now = new Date();
  const sameYear = now.getFullYear() === date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return sameYear ? `${month} 月 ${day} 日` : `${date.getFullYear()} 年 ${month} 月 ${day} 日`;
}

export function formatDate(iso: string | undefined | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function formatCount(value: number | undefined | null): string {
  const n = Number(value || 0);
  if (n >= 10000) {
    const v = n / 10000;
    return `${v >= 10 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')} 万`;
  }
  return String(n);
}

export function getErrorMessage(error: unknown, fallback = '出了点小问题，请稍后再试'): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function initials(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return '瓜';
  return Array.from(trimmed)[0].toUpperCase();
}

export function safeNext(raw: string | null): string {
  if (!raw) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

export function excerptOf(text: string, limit = 126): string {
  const compact = stripMediaTokens(text).replace(/\s+/g, ' ').trim();
  if (compact.length <= limit) return compact;
  return `${compact.slice(0, limit).replace(/[，。！？,.!?]+$/u, '')}…`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy copy
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
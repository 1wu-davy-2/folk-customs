import type { Category } from './types';

export const FALLBACK_CATEGORIES: Category[] = [
  { key: 'drama', label: '情感抓马', emoji: '💔', color: '#E4573C', desc: '爱恨情仇，句句有回响' },
  { key: 'work', label: '职场人间', emoji: '💼', color: '#1F6D52', desc: '工位附近的魔幻现实主义' },
  { key: 'campus', label: '校园树洞', emoji: '🎒', color: '#C58B22', desc: '宿舍、食堂与青春小事' },
  { key: 'neighbor', label: '邻里奇谈', emoji: '🏘️', color: '#67558F', desc: '小区、电梯和热心街坊' },
  { key: 'circle', label: '圈内速报', emoji: '📣', color: '#2F64A8', desc: '片场、行业与道听途说' },
  { key: 'midnight', label: '深夜闲聊', emoji: '🌙', color: '#3F3A4C', desc: '凌晨两点，适合说点真心话' },
];
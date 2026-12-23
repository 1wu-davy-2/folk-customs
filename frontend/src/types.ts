export interface Category {
  key: string;
  label: string;
  emoji: string;
  color: string;
  desc: string;
}

export interface UserPrivate {
  id: number;
  username: string;
  email: string;
  avatar_color: string;
  bio: string;
  created_at: string;
  phone: string | null;
  role: string;
  is_admin: boolean;
  is_active: boolean;
}

export interface Author {
  id: number;
  username: string;
  avatar_color: string;
  bio: string;
  created_at?: string;
  is_bot?: boolean;
}

export interface MediaItem {
  id?: number;
  object_key: string;
  media_type: 'image' | 'video';
  mime_type?: string;
  size_bytes?: number;
  original_name?: string;
  url?: string;
}

export interface UploadDraft {
  object_key: string;
  media_type: 'image' | 'video';
  mime_type: string;
  size_bytes: number;
  original_name: string;
  preview_url: string;
}

export interface UploadConfig {
  enabled: boolean;
  max_images: number;
  max_videos: number;
  max_image_mb: number;
  max_video_mb: number;
  accept: { image: string[]; video: string[] };
  presign_expire: number;
  max_notification_images?: number;
}

export interface PresignResponse {
  upload_url: string;
  object_key: string;
  method: 'PUT';
  headers: Record<string, string>;
  expires_in: number;
  media_type: 'image' | 'video';
  mime_type: string;
  original_name: string;
  purpose?: 'post' | 'notification';
}

export interface Post {
  id: number;
  title: string;
  excerpt: string;
  content?: string;
  category: string;
  category_label: string;
  category_emoji: string;
  category_color: string;
  tags: string[];
  view_count: number;
  like_count: number;
  comment_count: number;
  bookmark_count: number;
  created_at: string;
  updated_at: string;
  author: Author;
  liked: boolean;
  bookmarked: boolean;
  following_author: boolean;
  is_owner: boolean;
  hot_score: number;
  media: MediaItem[];
  is_deleted: boolean;
  deleted_at: string | null;
  is_takedown: boolean;
  takedown_at: string | null;
  takedown_reason?: string | null;
  status: 'active' | 'takedown' | 'deleted';
  locked: boolean;
}

export interface PostList {
  items: Post[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

export interface CommentItem {
  id: number;
  post_id: number;
  content: string;
  parent_id: number | null;
  reply_to_username: string | null;
  created_at: string;
  author: Author;
  is_owner: boolean;
  can_delete: boolean;
  is_post_author: boolean;
  replies?: CommentItem[];
  is_deleted: boolean;
  deleted_at: string | null;
}

export interface CommentList {
  items: CommentItem[];
  total: number;
  locked?: boolean;
}

export interface Meta {
  categories: Category[];
  hot_tags: { name: string; count: number }[];
  stats: { users: number; posts: number; comments: number; likes: number };
  slogan: string;
}

export interface SuggestedUser extends Author {
  post_count: number;
  likes_received: number;
  followers: number;
  is_following: boolean;
}

export interface Profile {
  id: number;
  username: string;
  avatar_color: string;
  bio: string;
  created_at: string;
  stats: {
    posts: number;
    likes_received: number;
    followers: number;
    following: number;
  };
  is_me: boolean;
  is_following: boolean;
}

export interface AuthResponse {
  user: UserPrivate;
}

export interface RegisterResponse {
  requires_verification: boolean;
  email: string;
  message: string;
}

export interface MeResponse {
  user: UserPrivate | null;
}

// ============ 管理端 ============

export interface AdminStats {
  users: number;
  active_users: number;
  admins: number;
  posts: number;
  deleted_posts: number;
  takedown_posts: number;
  comments: number;
  deleted_comments: number;
}

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  phone: string | null;
  role: string;
  is_admin: boolean;
  is_active: boolean;
  email_verified: boolean;
  avatar_color: string;
  bio: string;
  created_at: string;
  post_count: number;
  comment_count: number;
}

/** 管理端帖子：复用 Post 结构，且 content 必有正文。 */
export type AdminPost = Post & { content: string };

export interface AdminComment {
  id: number;
  post_id: number;
  post_title: string;
  content: string;
  parent_id: number | null;
  reply_to_username: string | null;
  created_at: string;
  is_deleted: boolean;
  deleted_at: string | null;
  deleted_by: number | null;
  author: Author;
}

export interface AdminList<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

// ============ 通知 ============

export type NotificationLevel = 'info' | 'success' | 'warning';

export interface NotificationImage {
  object_key?: string;
  url: string;
  original_name?: string;
  mime_type?: string;
}

export interface NotificationImagePayload {
  object_key: string;
  original_name?: string;
  mime_type?: string;
  size_bytes?: number;
}

export type NotificationEffectiveStatus = 'active' | 'scheduled' | 'ended' | 'inactive';

export interface UserNotification {
  id: number;
  title: string;
  content: string;
  level: NotificationLevel;
  created_at: string;
  images: NotificationImage[];
  start_at?: string | null;
  end_at?: string | null;
}

export interface NotificationUnreadResponse {
  items: UserNotification[];
  total: number;
}

export interface AdminNotification {
  id: number;
  title: string;
  content: string;
  level: NotificationLevel;
  is_active: boolean;
  created_by: number | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
  read_count: number;
  start_at: string | null;
  end_at: string | null;
  effective_status: NotificationEffectiveStatus;
  images: NotificationImage[];
}

export interface AdminNotificationPayload {
  title: string;
  content: string;
  level: NotificationLevel;
  is_active: boolean;
  start_at?: string | null;
  end_at?: string | null;
  images?: NotificationImagePayload[];
}

export interface AdminNotificationList {
  items: AdminNotification[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

// ============ 机器人秘钥 ============

export interface AdminBotKey {
  id: number;
  name: string;
  key_prefix: string;
  created_by: number | null;
  created_by_name?: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  is_active: boolean;
}

export interface AdminBotKeyList {
  items: AdminBotKey[];
  total: number;
}
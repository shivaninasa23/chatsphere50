import { User, Chat, Message } from './types';

export const CURRENT_USER_ID = 'self';

export const initialUsers: User[] = [];

export const initialChats: Chat[] = [];

export const initialMessages: Message[] = [];

export const stickerList = [
  'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?auto=format&fit=crop&w=150&h=150&q=80', // space panda
  'https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?auto=format&fit=crop&w=150&h=150&q=80', // cute anime cat
  'https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=150&h=150&q=80', // nebula
  'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=150&h=150&q=80', // magical clover
  'https://images.unsplash.com/photo-1502082553048-f009c37129b9?auto=format&fit=crop&w=150&h=150&q=80', // golden leaf
  'https://images.unsplash.com/photo-1550684848-fac1c5b4e853?auto=format&fit=crop&w=150&h=150&q=80', // electric glitch
];

export const gifList = [
  { name: 'Shipped It!', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExM3N5YTNwYzRlcnMxZTVuMDlkMzl2ZHJiaXJ1ODRhNTR1dWU3azZvaCZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/2S3Aj8OeK40c0/giphy.gif' },
  { name: 'Thumbs Up', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExNWRhMmV0MDllZWh6dHA0Nmh0dnI1YTVtdTZnbWZ1cm5rbThzOHAwMCZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/3o7abKhOpu0NXS3HBC/giphy.gif' },
  { name: 'Happy Dance', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExdzB2M2NzbzZ4ODUwdHlyd3F2Z2h4ZXpxdWYyZTVrZWFtN2lyajRkNyZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/l3vRlTGCyCOhyUOiA/giphy.gif' },
  { name: 'Mind Blown', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExOTV5M3pjN280a3l4ZW9nZzV0M2pvaWk4ejcwcWJmd3kzbXZ4ZHMyYyZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/26ufdipOdXMclvMGc/giphy.gif' },
];

export interface WallpaperPreset {
  id: string;
  name: string;
  type: 'pattern' | 'image';
  value: string;
}

export const presetWallpapers: WallpaperPreset[] = [
  { id: 'solid', name: 'Slate Solid', type: 'pattern', value: 'solid' },
  { id: 'stars', name: 'Cosmic Stars', type: 'pattern', value: 'stars' },
  { id: 'nodes', name: 'Grid Nodes', type: 'pattern', value: 'nodes' },
  { id: 'sunset-glow', name: 'Sunset Radiance', type: 'pattern', value: 'sunset-glow' },
  { id: 'matrix', name: 'Emerald Matrix', type: 'pattern', value: 'matrix' },
  { id: 'nebula', name: 'Nebula Deep Space', type: 'image', value: 'https://images.unsplash.com/photo-1506318137071-a8e063b4bec0?auto=format&fit=crop&w=1200&q=80' },
  { id: 'cyberpunk', name: 'Cyber City Lights', type: 'image', value: 'https://images.unsplash.com/photo-1515621061946-eff1c2a352bd?auto=format&fit=crop&w=1200&q=80' },
  { id: 'mountains', name: 'Minimalist Mountains', type: 'image', value: 'https://images.unsplash.com/photo-1486873249359-2731bd6dafc7?auto=format&fit=crop&w=1200&q=80' },
  { id: 'clouds', name: 'Dreamy Pastel Clouds', type: 'image', value: 'https://images.unsplash.com/photo-1534796636912-3b95b3ab5986?auto=format&fit=crop&w=1200&q=80' }
];

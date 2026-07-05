import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import { User, Chat, Message, SystemNotification, UserSettings } from "./src/types";
import { Logger } from "./server-logger";

const DB_FILE = path.join(process.cwd(), "database.json");

export interface UserCredential {
  email: string;
  passwordHash: string;
  isVerified: boolean;
  verificationCode?: string;
  verificationCodeExpires?: string;
  resetToken?: string;
  resetTokenExpires?: string;
  failedAttempts: number;
  lockUntil?: string;
}

export interface PendingRegistration {
  email: string;
  passwordHash: string;
  fullName: string;
  verificationCode: string;
  verificationCodeExpires: string;
}

export interface UserSession {
  id: string;
  userId: string;
  expiresAt: string;
  userAgent?: string;
  ip?: string;
}

interface DatabaseSchema {
  users: { [id: string]: User };
  chats: { [id: string]: Chat };
  messages: Message[];
  notifications: SystemNotification[];
  settings: { [userId: string]: UserSettings };
  credentials: { [email: string]: UserCredential };
  pendingRegistrations: { [email: string]: PendingRegistration };
  sessions: { [sessionId: string]: UserSession };
  uploads?: { [sha256: string]: { filename: string; originalName: string; mimeType: string; size: number; thumbnail?: string } };
}

// Default settings helper
function createDefaultSettings(userId: string): UserSettings {
  return {
    theme: "dark",
    language: "en",
    notifications: { sound: true, browser: true, previews: true },
    blockedUsers: [],
    privacy: { lastSeen: "everyone", profilePhoto: "everyone", readReceipts: true },
    autoReplyEnabled: true,
    chatWallpaper: "solid",
    chatWallpapers: {},
  };
}

// Initial seed data to populate the database tables on first launch (so we have a live team to message)
const seedUsers: User[] = [
  {
    id: "ai_bot",
    name: "ChatSphere AI",
    username: "chatsphere_ai",
    avatar: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=150&h=150&q=80",
    bio: "Your advanced artificial intelligence assistant, powered by Gemini. Ask me anything!",
    status: "online",
    phone: "+1 (800) AI-SPHERE",
    email: "assistant@chatsphere.ai",
    createdDate: "Feb 01, 2026",
  },
];

class FileDatabase {
  private cache: DatabaseSchema = {
    users: {},
    chats: {},
    messages: [],
    notifications: [],
    settings: {},
    credentials: {},
    pendingRegistrations: {},
    sessions: {},
  };

  // --- Optimized In-Memory Index Maps ---
  private userByEmailIndex = new Map<string, User>();
  private userByUsernameIndex = new Map<string, User>();
  private chatByIdIndex = new Map<string, Chat>();
  private chatsByMemberIndex = new Map<string, Set<string>>(); // userId -> Set of chatIds
  private messagesByChatIndex = new Map<string, Message[]>();  // chatId -> messages array
  private settingsByUserIdIndex = new Map<string, UserSettings>();
  private credentialsByEmailIndex = new Map<string, UserCredential>();
  private credentialsByResetTokenIndex = new Map<string, UserCredential>();
  private sessionsBySessionIdIndex = new Map<string, UserSession>();
  private sessionsByUserIdIndex = new Map<string, Set<string>>(); // userId -> Set of sessionIds
  private notificationsByUserIdIndex = new Map<string, SystemNotification[]>(); // userId -> notifications array

  constructor() {
    this.load();
    this.setupBackups();
  }

  private rebuildIndexes() {
    this.userByEmailIndex.clear();
    this.userByUsernameIndex.clear();
    this.chatByIdIndex.clear();
    this.chatsByMemberIndex.clear();
    this.messagesByChatIndex.clear();
    this.settingsByUserIdIndex.clear();
    this.credentialsByEmailIndex.clear();
    this.credentialsByResetTokenIndex.clear();
    this.sessionsBySessionIdIndex.clear();
    this.sessionsByUserIdIndex.clear();
    this.notificationsByUserIdIndex.clear();

    // Index Users
    if (this.cache.users) {
      for (const u of Object.values(this.cache.users)) {
        if (u.email) this.userByEmailIndex.set(u.email.toLowerCase(), u);
        this.userByUsernameIndex.set(u.username.toLowerCase(), u);
      }
    }

    // Index Chats
    if (this.cache.chats) {
      for (const c of Object.values(this.cache.chats)) {
        this.chatByIdIndex.set(c.id, c);
        for (const mId of c.memberIds) {
          if (!this.chatsByMemberIndex.has(mId)) {
            this.chatsByMemberIndex.set(mId, new Set());
          }
          this.chatsByMemberIndex.get(mId)!.add(c.id);
        }
      }
    }

    // Index Messages
    if (this.cache.messages) {
      for (const m of this.cache.messages) {
        if (!this.messagesByChatIndex.has(m.chatId)) {
          this.messagesByChatIndex.set(m.chatId, []);
        }
        this.messagesByChatIndex.get(m.chatId)!.push(m);
      }
    }

    // Index Settings
    if (this.cache.settings) {
      for (const [uId, s] of Object.entries(this.cache.settings)) {
        this.settingsByUserIdIndex.set(uId, s);
      }
    }

    // Index Credentials
    if (this.cache.credentials) {
      for (const [email, cred] of Object.entries(this.cache.credentials)) {
        this.credentialsByEmailIndex.set(email.toLowerCase(), cred);
        if (cred.resetToken) {
          this.credentialsByResetTokenIndex.set(cred.resetToken, cred);
        }
      }
    }

    // Index Sessions
    if (this.cache.sessions) {
      for (const [sId, s] of Object.entries(this.cache.sessions)) {
        this.sessionsBySessionIdIndex.set(sId, s);
        if (!this.sessionsByUserIdIndex.has(s.userId)) {
          this.sessionsByUserIdIndex.set(s.userId, new Set());
        }
        this.sessionsByUserIdIndex.get(s.userId)!.add(sId);
      }
    }

    // Index Notifications
    if (this.cache.notifications) {
      for (const n of this.cache.notifications) {
        const uId = n.id.split('_')[0];
        if (uId) {
          if (!this.notificationsByUserIdIndex.has(uId)) {
            this.notificationsByUserIdIndex.set(uId, []);
          }
          this.notificationsByUserIdIndex.get(uId)!.push(n);
        }
      }
    }
  }

  private load() {
    try {
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, "utf-8");
        this.cache = JSON.parse(raw);
        if (!this.cache.credentials) this.cache.credentials = {};
        if (!this.cache.pendingRegistrations) this.cache.pendingRegistrations = {};
        if (!this.cache.sessions) this.cache.sessions = {};

        // Programmatically prune hardcoded demo/mock users, credentials, and their conversations
        const mockUserIds = new Set(["sarah", "marcus", "elena", "liam", "alex_rivera"]);
        for (const uId of mockUserIds) {
          delete this.cache.users[uId];
          delete this.cache.settings[uId];
        }

        const mockEmails = new Set(["sarah@chatsphere.io", "marcus@chatsphere.io", "elena@chatsphere.io", "liam@chatsphere.io", "demo@chatsphere.io", "assistant@chatsphere.ai"]);
        for (const email of mockEmails) {
          delete this.cache.credentials[email];
        }

        for (const chatId of Object.keys(this.cache.chats)) {
          const chat = this.cache.chats[chatId];
          const isMockChatId = chatId.startsWith("chat_sarah") || chatId.startsWith("chat_marcus") || chatId.startsWith("group_launch");
          const hasMockMembers = chat.memberIds.some(id => mockUserIds.has(id));
          if (isMockChatId || hasMockMembers) {
            delete this.cache.chats[chatId];
          }
        }

        this.cache.messages = this.cache.messages.filter(msg => {
          const isMockMsgId = msg.id.startsWith("m_s_") || msg.id.startsWith("m_m_") || msg.id.startsWith("m_g_") || msg.id.startsWith("m_incoming_") || msg.id === "m_ai_1" || (msg.id.endsWith("_1") && msg.senderId === "ai_bot");
          const hasMockChat = !this.cache.chats[msg.chatId] && msg.chatId !== "chat_ai" && !msg.chatId.startsWith("chat_ai_");
          return !isMockMsgId && !hasMockChat;
        });

        Logger.info(`Loaded database from file: ${DB_FILE}`);
        this.rebuildIndexes();
        this.save();

        // Auto-create direct 1-to-1 chats for all registered users
        this.ensureMutualChats();
      } else {
        this.seed();
      }
    } catch (err) {
      Logger.dbError("Failed to load database from file, starting fresh", err, { filePath: DB_FILE });
      this.seed();
    }
  }

  private isWriting = false;
  private pendingWrite = false;

  private save() {
    if (this.isWriting) {
      this.pendingWrite = true;
      return;
    }

    this.isWriting = true;
    this.pendingWrite = false;

    try {
      const tempFile = DB_FILE + ".tmp";
      fs.writeFileSync(tempFile, JSON.stringify(this.cache, null, 2), "utf-8");
      fs.renameSync(tempFile, DB_FILE);
    } catch (err) {
      Logger.dbError("Failed to save database to file atomically", err, { filePath: DB_FILE });
    } finally {
      this.isWriting = false;
      if (this.pendingWrite) {
        setTimeout(() => this.save(), 50);
      }
    }
  }

  private setupBackups() {
    const backupDir = path.join(process.cwd(), "data", "backups");
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    // Run initial backup asynchronously
    setTimeout(() => {
      this.runBackup();
    }, 1000);

    // Schedule backups periodically based on BACKUP_INTERVAL_HOURS
    const intervalHours = parseInt(process.env.BACKUP_INTERVAL_HOURS || "24", 10);
    const intervalMs = intervalHours * 60 * 60 * 1000;
    
    setInterval(() => {
      this.runBackup();
    }, intervalMs);
  }

  public runBackup() {
    const backupDir = path.join(process.cwd(), "data", "backups");
    if (!fs.existsSync(DB_FILE)) return;

    try {
      const dateStr = new Date().toISOString().replace(/[:.]/g, "-");
      const backupFile = path.join(backupDir, `database_backup_${dateStr}.json`);
      fs.copyFileSync(DB_FILE, backupFile);
      Logger.info(`Database backup created successfully: ${backupFile}`);

      // Keep only the last 10 backups to prevent disk bloat
      const files = fs.readdirSync(backupDir)
        .filter(f => f.startsWith("database_backup_") && f.endsWith(".json"))
        .map(f => ({ name: f, path: path.join(backupDir, f), mtime: fs.statSync(path.join(backupDir, f)).mtime }));

      if (files.length > 10) {
        files.sort((a, b) => a.mtime.getTime() - b.mtime.getTime());
        const toDelete = files.slice(0, files.length - 10);
        for (const file of toDelete) {
          fs.unlinkSync(file.path);
          Logger.info(`Cleaned up outdated backup file: ${file.name}`);
        }
      }
    } catch (err) {
      Logger.dbError("Database automated backup operation failed", err, { backupDir });
    }
  }

  private seed() {
    console.log("[Database] Seeding fresh database...");
    this.cache = {
      users: {},
      chats: {},
      messages: [],
      notifications: [],
      settings: {},
      credentials: {},
      pendingRegistrations: {},
      sessions: {},
    };

    // Add seed users & default credentials hashed
    const defaultHash = bcrypt.hashSync("password123", 10);
    for (const u of seedUsers) {
      this.cache.users[u.id] = u;
      this.cache.settings[u.id] = createDefaultSettings(u.id);
      if (u.email) {
        this.cache.credentials[u.email.toLowerCase()] = {
          email: u.email.toLowerCase(),
          passwordHash: defaultHash,
          isVerified: true,
          failedAttempts: 0
        };
      }
    }

    // Default system conversations
    const systemChats: Chat[] = [
      {
        id: "chat_ai",
        isGroup: false,
        name: "ChatSphere AI",
        avatar: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=150&h=150&q=80",
        description: "Autonomous AI Assistant. Answers questions, analyzes files, and acts as your personalized assistant.",
        memberIds: ["ai_bot"], // other member IDs will be added dynamically when users start a session
        adminIds: [],
        lastMessageTimestamp: "2026-07-04T01:00:00Z",
        unreadCount: 0,
        isPinned: true,
      },
    ];

    for (const c of systemChats) {
      this.cache.chats[c.id] = c;
    }

    this.rebuildIndexes();
    this.save();
  }

  // --- Users Table operations ---
  public getUsers(): User[] {
    return Object.values(this.cache.users);
  }

  public getUser(id: string): User | undefined {
    return this.cache.users[id];
  }

  public getUserByUsername(username: string): User | undefined {
    return this.userByUsernameIndex.get(username.toLowerCase());
  }

  public getUserByEmail(email: string): User | undefined {
    return this.userByEmailIndex.get(email.toLowerCase());
  }

  public addUser(user: User): User {
    this.cache.users[user.id] = user;
    if (user.email) {
      this.userByEmailIndex.set(user.email.toLowerCase(), user);
    }
    this.userByUsernameIndex.set(user.username.toLowerCase(), user);
    if (!this.cache.settings[user.id]) {
      const settings = createDefaultSettings(user.id);
      this.cache.settings[user.id] = settings;
      this.settingsByUserIdIndex.set(user.id, settings);
    }
    this.save();
    
    // Auto-create 1-to-1 direct chats for all registered human users
    this.ensureMutualChats();

    return user;
  }

  public updateUser(id: string, updates: Partial<User>): User {
    const existing = this.cache.users[id];
    const oldEmail = existing?.email;
    const oldUsername = existing?.username;

    const updated = { ...existing, ...updates, id } as User;
    this.cache.users[id] = updated;

    // Maintain indexes
    if (oldEmail && oldEmail.toLowerCase() !== updated.email?.toLowerCase()) {
      this.userByEmailIndex.delete(oldEmail.toLowerCase());
    }
    if (updated.email) {
      this.userByEmailIndex.set(updated.email.toLowerCase(), updated);
    }

    if (oldUsername && oldUsername.toLowerCase() !== updated.username.toLowerCase()) {
      this.userByUsernameIndex.delete(oldUsername.toLowerCase());
    }
    this.userByUsernameIndex.set(updated.username.toLowerCase(), updated);

    this.save();
    return updated;
  }

  // --- Cascading User Deletion (Foreign Keys Optimization) ---
  public deleteUser(userId: string) {
    if (!this.cache.users[userId]) return;

    // 1. Clean up settings
    delete this.cache.settings[userId];
    this.settingsByUserIdIndex.delete(userId);

    // 2. Clean up credentials
    const user = this.cache.users[userId];
    if (user.email) {
      const lowerEmail = user.email.toLowerCase();
      delete this.cache.credentials[lowerEmail];
      this.credentialsByEmailIndex.delete(lowerEmail);
    }

    // 3. Clean up sessions
    this.deleteSessionsForUser(userId);

    // 4. Clean up notifications
    this.cache.notifications = this.cache.notifications.filter(n => !n.id.startsWith(`${userId}_`));
    this.notificationsByUserIdIndex.delete(userId);

    // 5. Clean up chats and membership index
    const userChats = this.getChatsForUser(userId);
    for (const chat of userChats) {
      if (chat.isGroup) {
        // Remove user from group chat
        const newMembers = chat.memberIds.filter(id => id !== userId);
        const newAdmins = chat.adminIds.filter(id => id !== userId);
        if (newMembers.length === 0) {
          this.deleteChat(chat.id);
        } else {
          this.updateChat(chat.id, { memberIds: newMembers, adminIds: newAdmins });
        }
      } else {
        // Direct messages are deleted when one user is deleted
        this.deleteChat(chat.id);
      }
    }

    // 6. Delete user record and indexes
    delete this.cache.users[userId];
    if (user.email) this.userByEmailIndex.delete(user.email.toLowerCase());
    this.userByUsernameIndex.delete(user.username.toLowerCase());

    this.save();
  }

  // --- Chats Table operations ---
  public getChats(): Chat[] {
    return Object.values(this.cache.chats);
  }

  public getChatsForUser(userId: string): Chat[] {
    const chatIds = this.chatsByMemberIndex.get(userId);
    if (!chatIds) return [];
    
    const chats: Chat[] = [];
    for (const cId of chatIds) {
      const c = this.cache.chats[cId];
      if (c) chats.push(c);
    }
    return chats;
  }

  public getChat(id: string): Chat | undefined {
    return this.cache.chats[id];
  }

  public addChat(chat: Chat): Chat {
    this.cache.chats[chat.id] = chat;
    this.chatByIdIndex.set(chat.id, chat);

    for (const mId of chat.memberIds) {
      if (!this.chatsByMemberIndex.has(mId)) {
        this.chatsByMemberIndex.set(mId, new Set());
      }
      this.chatsByMemberIndex.get(mId)!.add(chat.id);
    }

    this.save();
    return chat;
  }

  public updateChat(id: string, updates: Partial<Chat>): Chat {
    const existing = this.cache.chats[id];
    if (!existing) throw new Error(`Chat ${id} not found`);

    const oldMemberIds = existing.memberIds;
    const updated = { ...existing, ...updates } as Chat;
    this.cache.chats[id] = updated;
    this.chatByIdIndex.set(id, updated);

    // If membership changed, update indexing accordingly
    if (updates.memberIds) {
      const newMemberSet = new Set(updates.memberIds);
      for (const mId of oldMemberIds) {
        if (!newMemberSet.has(mId)) {
          this.chatsByMemberIndex.get(mId)?.delete(id);
        }
      }
      for (const mId of updates.memberIds) {
        if (!this.chatsByMemberIndex.has(mId)) {
          this.chatsByMemberIndex.set(mId, new Set());
        }
        this.chatsByMemberIndex.get(mId)!.add(id);
      }
    }

    this.save();
    return updated;
  }

  public deleteChat(id: string) {
    const chat = this.cache.chats[id];
    if (chat) {
      delete this.cache.chats[id];
      this.chatByIdIndex.delete(id);

      // Clean up membership indexing references
      for (const mId of chat.memberIds) {
        this.chatsByMemberIndex.get(mId)?.delete(id);
      }

      // Also delete all messages for this chat (Cascading Delete / Referential Integrity)
      this.cache.messages = this.cache.messages.filter((m) => m.chatId !== id);
      this.messagesByChatIndex.delete(id);

      this.save();
    }
  }

  // --- Messages Table operations ---
  public getMessages(): Message[] {
    return this.cache.messages;
  }

  public getMessagesForChat(chatId: string): Message[] {
    return this.messagesByChatIndex.get(chatId) || [];
  }

  public getMessage(id: string): Message | undefined {
    // Highly optimized index scan or array search fallback
    const chatId = id.split('_')[0]; // message IDs are formatted like m_ai_1 or m_172021111_1
    if (chatId && this.messagesByChatIndex.has(chatId)) {
      const found = this.messagesByChatIndex.get(chatId)!.find(m => m.id === id);
      if (found) return found;
    }
    return this.cache.messages.find((m) => m.id === id);
  }

  public addMessage(message: Message): Message {
    this.cache.messages.push(message);
    if (!this.messagesByChatIndex.has(message.chatId)) {
      this.messagesByChatIndex.set(message.chatId, []);
    }
    this.messagesByChatIndex.get(message.chatId)!.push(message);
    this.save();
    return message;
  }

  public updateMessage(id: string, updates: Partial<Message>): Message {
    const index = this.cache.messages.findIndex((m) => m.id === id);
    if (index === -1) throw new Error(`Message ${id} not found`);
    
    const original = this.cache.messages[index];
    const updated = { ...original, ...updates } as Message;
    this.cache.messages[index] = updated;

    // Update index references
    const chatMsgs = this.messagesByChatIndex.get(original.chatId);
    if (chatMsgs) {
      const idxInChat = chatMsgs.findIndex(m => m.id === id);
      if (idxInChat !== -1) {
        chatMsgs[idxInChat] = updated;
      }
    }

    this.save();
    return updated;
  }

  // --- Notifications Table operations ---
  public getNotificationsForUser(userId: string): SystemNotification[] {
    return this.notificationsByUserIdIndex.get(userId) || [];
  }

  public addNotification(userId: string, notification: Omit<SystemNotification, "id">): SystemNotification {
    const id = `${userId}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const fullNotification = { ...notification, id };
    this.cache.notifications.push(fullNotification);

    if (!this.notificationsByUserIdIndex.has(userId)) {
      this.notificationsByUserIdIndex.set(userId, []);
    }
    this.notificationsByUserIdIndex.get(userId)!.push(fullNotification);

    this.save();
    return fullNotification;
  }

  public markNotificationsAsRead(userId: string) {
    this.cache.notifications = this.cache.notifications.map((n) => {
      if (n.id.startsWith(`${userId}_`)) {
        return { ...n, read: true };
      }
      return n;
    });

    const userNotifs = this.notificationsByUserIdIndex.get(userId);
    if (userNotifs) {
      for (const n of userNotifs) {
        n.read = true;
      }
    }

    this.save();
  }

  public clearNotifications(userId: string) {
    this.cache.notifications = this.cache.notifications.filter(n => !n.id.startsWith(`${userId}_`));
    this.notificationsByUserIdIndex.delete(userId);
    this.save();
  }

  // --- Settings Table operations ---
  public getSettings(userId: string): UserSettings {
    let settings = this.settingsByUserIdIndex.get(userId);
    if (!settings) {
      settings = createDefaultSettings(userId);
      this.cache.settings[userId] = settings;
      this.settingsByUserIdIndex.set(userId, settings);
      this.save();
    }
    return settings;
  }

  public updateSettings(userId: string, updates: Partial<UserSettings>): UserSettings {
    const existing = this.getSettings(userId);
    const updated = { ...existing, ...updates } as UserSettings;
    this.cache.settings[userId] = updated;
    this.settingsByUserIdIndex.set(userId, updated);
    this.save();
    return updated;
  }

  public ensureUserSeededConversations(userId: string) {
    if (userId === "ai_bot") return;

    let modified = false;

    // 1. Private AI Chat
    const aiChatId = `chat_ai_${userId}`;
    if (!this.cache.chats[aiChatId]) {
      this.cache.chats[aiChatId] = {
        id: aiChatId,
        isGroup: false,
        name: "ChatSphere AI",
        avatar: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=150&h=150&q=80",
        description: "Autonomous AI Assistant. Answers questions, analyzes files, and acts as your personalized assistant.",
        memberIds: ["ai_bot", userId],
        adminIds: [],
        lastMessageTimestamp: new Date().toISOString(),
        unreadCount: 0,
        isPinned: true,
      };
      modified = true;
    }

    if (modified) {
      this.rebuildIndexes();
      this.save();
    }
  }

  public ensureMutualChats() {
    let modified = false;
    const realUsers = Object.values(this.cache.users).filter(u => u.id !== "ai_bot");
    for (let i = 0; i < realUsers.length; i++) {
      for (let j = i + 1; j < realUsers.length; j++) {
        const u1 = realUsers[i];
        const u2 = realUsers[j];
        
        // Check if a direct chat between u1 and u2 already exists
        const exists = Object.values(this.cache.chats).some(c => 
          !c.isGroup && 
          c.memberIds.includes(u1.id) && 
          c.memberIds.includes(u2.id)
        );
        
        if (!exists) {
          const chatId = `chat_${u1.id}_${u2.id}`;
          this.cache.chats[chatId] = {
            id: chatId,
            isGroup: false,
            name: `${u1.name} & ${u2.name}`,
            avatar: "",
            description: `One-to-one conversation between ${u1.name} and ${u2.name}.`,
            memberIds: [u1.id, u2.id],
            adminIds: [],
            lastMessageTimestamp: new Date().toISOString(),
            unreadCount: 0,
          };
          modified = true;
        }
      }
    }
    if (modified) {
      this.rebuildIndexes();
      this.save();
    }
  }

  // --- Credentials operations ---
  public getCredential(email: string): UserCredential | undefined {
    return this.credentialsByEmailIndex.get(email.toLowerCase());
  }

  public setCredential(email: string, cred: Partial<UserCredential>): UserCredential {
    if (!this.cache.credentials) this.cache.credentials = {};
    const lowerEmail = email.toLowerCase();
    const existing = this.credentialsByEmailIndex.get(lowerEmail) || {
      email: lowerEmail,
      passwordHash: "",
      isVerified: false,
      failedAttempts: 0
    };
    const updated = { ...existing, ...cred } as UserCredential;
    this.cache.credentials[lowerEmail] = updated;
    this.credentialsByEmailIndex.set(lowerEmail, updated);

    if (updated.resetToken) {
      this.credentialsByResetTokenIndex.set(updated.resetToken, updated);
    }

    this.save();
    return updated;
  }

  public deleteCredential(email: string) {
    if (!this.cache.credentials) this.cache.credentials = {};
    const lowerEmail = email.toLowerCase();
    const cred = this.credentialsByEmailIndex.get(lowerEmail);
    if (cred) {
      delete this.cache.credentials[lowerEmail];
      this.credentialsByEmailIndex.delete(lowerEmail);
      if (cred.resetToken) {
        this.credentialsByResetTokenIndex.delete(cred.resetToken);
      }
      this.save();
    }
  }

  public getCredentialByResetToken(token: string): UserCredential | undefined {
    return this.credentialsByResetTokenIndex.get(token);
  }

  // --- Pending Registrations operations ---
  public getPendingRegistration(email: string): PendingRegistration | undefined {
    if (!this.cache.pendingRegistrations) this.cache.pendingRegistrations = {};
    return this.cache.pendingRegistrations[email.toLowerCase()];
  }

  public setPendingRegistration(email: string, reg: PendingRegistration | undefined): PendingRegistration | undefined {
    if (!this.cache.pendingRegistrations) this.cache.pendingRegistrations = {};
    const lowerEmail = email.toLowerCase();
    if (reg === undefined) {
      delete this.cache.pendingRegistrations[lowerEmail];
    } else {
      this.cache.pendingRegistrations[lowerEmail] = reg;
    }
    this.save();
    return reg;
  }

  // --- Sessions operations ---
  public getSession(sessionId: string): UserSession | undefined {
    return this.sessionsBySessionIdIndex.get(sessionId);
  }

  public setSession(sessionId: string, session: UserSession | undefined): UserSession | undefined {
    if (!this.cache.sessions) this.cache.sessions = {};
    const existing = this.sessionsBySessionIdIndex.get(sessionId);

    if (session === undefined) {
      if (existing) {
        delete this.cache.sessions[sessionId];
        this.sessionsBySessionIdIndex.delete(sessionId);
        this.sessionsByUserIdIndex.get(existing.userId)?.delete(sessionId);
      }
    } else {
      this.cache.sessions[sessionId] = session;
      this.sessionsBySessionIdIndex.set(sessionId, session);
      
      if (!this.sessionsByUserIdIndex.has(session.userId)) {
        this.sessionsByUserIdIndex.set(session.userId, new Set());
      }
      this.sessionsByUserIdIndex.get(session.userId)!.add(sessionId);
    }
    this.save();
    return session;
  }

  public deleteSessionsForUser(userId: string) {
    if (!this.cache.sessions) this.cache.sessions = {};
    const sessionIds = this.sessionsByUserIdIndex.get(userId);
    if (sessionIds) {
      for (const sId of sessionIds) {
        delete this.cache.sessions[sId];
        this.sessionsBySessionIdIndex.delete(sId);
      }
      this.sessionsByUserIdIndex.delete(userId);
      this.save();
    }
  }

  // --- Uploads operations ---
  public getUploadByHash(sha256: string): { filename: string; originalName: string; mimeType: string; size: number; thumbnail?: string } | undefined {
    if (!this.cache.uploads) this.cache.uploads = {};
    return this.cache.uploads[sha256];
  }

  public addUpload(sha256: string, data: { filename: string; originalName: string; mimeType: string; size: number; thumbnail?: string }) {
    if (!this.cache.uploads) this.cache.uploads = {};
    this.cache.uploads[sha256] = data;
    this.save();
  }

  // --- Optimized Query and Search Helper APIs ---
  public searchUsers(query: string): User[] {
    const lowerQuery = query.toLowerCase().trim();
    if (!lowerQuery) return this.getUsers();

    return Object.values(this.cache.users).filter(
      (u) =>
        u.name.toLowerCase().includes(lowerQuery) ||
        u.username.toLowerCase().includes(lowerQuery) ||
        (u.bio && u.bio.toLowerCase().includes(lowerQuery)) ||
        (u.email && u.email.toLowerCase().includes(lowerQuery))
    );
  }

  public searchMessagesInChat(chatId: string, query: string): Message[] {
    const messages = this.getMessagesForChat(chatId);
    const lowerQuery = query.toLowerCase().trim();
    if (!lowerQuery) return messages;

    return messages.filter((m) => m.content.toLowerCase().includes(lowerQuery));
  }

  public getUnreadMessageCountForUser(userId: string): number {
    const userChats = this.getChatsForUser(userId);
    const chatIds = new Set(userChats.map(c => c.id));
    
    let count = 0;
    for (const [chatId, messages] of this.messagesByChatIndex) {
      if (chatIds.has(chatId)) {
        for (let i = messages.length - 1; i >= 0; i--) {
          const m = messages[i];
          if (m.senderId !== userId && m.status !== 'seen') {
            count++;
          }
        }
      }
    }
    return count;
  }
}

export const db = new FileDatabase();

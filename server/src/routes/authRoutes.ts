import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db.js';
import { authMiddleware, signToken, type AuthedRequest } from '../auth.js';
import { sanitizeUser, type UserRow } from '../helpers.js';

const AVATAR_COLORS = [
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#f97316',
  '#10b981',
  '#06b6d4',
  '#3b82f6',
];

export const authRoutes = Router();

authRoutes.post('/auth/register', async (req, res) => {
  try {
    const rawUsername = String(req.body?.username || '').trim();
    const displayName = String(req.body?.displayName || rawUsername).trim();
    const password = String(req.body?.password || '');

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername)) {
      res.status(400).json({ error: 'Логин: от 3 до 24 символов (латиница, цифры, _)' });
      return;
    }
    if (password.length < 4) {
      res.status(400).json({ error: 'Пароль должен быть не короче 4 символов' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(rawUsername);
    if (existing) {
      res.status(409).json({ error: 'Этот логин уже занят' });
      return;
    }

    const id = uuidv4();
    const now = Date.now();
    const passwordHash = await bcrypt.hash(password, 10);
    const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, avatar_color, bio, last_seen, created_at)
       VALUES (?, ?, ?, ?, ?, '', ?, ?)`
    ).run(id, rawUsername.toLowerCase(), displayName || rawUsername, passwordHash, avatarColor, now, now);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow;
    const token = signToken({ userId: user.id, username: user.username });
    res.status(201).json({ token, user: sanitizeUser(user) });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Ошибка регистрации' });
  }
});

authRoutes.post('/auth/login', async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as
      | (UserRow & { password_hash: string })
      | undefined;

    if (!user) {
      res.status(401).json({ error: 'Неверный логин или пароль' });
      return;
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Неверный логин или пароль' });
      return;
    }

    const token = signToken({ userId: user.id, username: user.username });
    res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Ошибка входа' });
  }
});

authRoutes.get('/auth/me', authMiddleware, (req: AuthedRequest, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.userId) as UserRow | undefined;
  if (!user) {
    res.status(404).json({ error: 'Пользователь не найден' });
    return;
  }
  res.json({ user: sanitizeUser(user) });
});

authRoutes.get('/users/search', authMiddleware, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const me = req.user!.userId;

  const rows = q
    ? (db
        .prepare(
          `SELECT * FROM users
           WHERE id != ? AND (LOWER(username) LIKE ? OR LOWER(display_name) LIKE ?)
           ORDER BY display_name ASC LIMIT 30`
        )
        .all(me, `%${q}%`, `%${q}%`) as UserRow[])
    : (db
        .prepare('SELECT * FROM users WHERE id != ? ORDER BY last_seen DESC LIMIT 30')
        .all(me) as UserRow[]);

  res.json({ users: rows.map(sanitizeUser) });
});

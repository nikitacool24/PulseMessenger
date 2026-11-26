import express from 'express';
import http from 'node:http';
import cors from 'cors';
import { Server } from 'socket.io';
import { uploadsDir } from './db.js';
import { authRoutes } from './routes/authRoutes.js';
import { createChatRoutes } from './routes/chatRoutes.js';
import { uploadRoutes } from './routes/uploadRoutes.js';
import { setupSocket } from './socket.js';

const PORT = Number(process.env.PORT) || 3001;

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(uploadsDir));

let io: Server | null = null;
const getIO = () => io;

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
});

app.use('/api', authRoutes);
app.use('/api', uploadRoutes);
app.use('/api', createChatRoutes(getIO));

const server = http.createServer(app);
io = new Server(server, {
  cors: {
    origin: true,
    credentials: true,
  },
});

setupSocket(io);

server.listen(PORT, () => {
  console.log(`[SERVER] Pulse Messenger backend listening on http://localhost:${PORT}`);
});

import { Server as SocketIOServer } from 'socket.io';
import { Server as HttpServer } from 'http';
import { prisma } from '../database/prisma';
import { SOCKET_EVENTS } from '@discord-clone/shared';
import cookie from 'cookie';
import { config } from '../config';
import { setupVoiceSocket } from './voiceSocket';

let ioInstance: SocketIOServer | null = null;

export function initializeSockets(httpServer: HttpServer): SocketIOServer {
  const allowedOrigins = config.portableMode
    ? [
        config.frontendUrl,
        `http://127.0.0.1:${config.port}`,
        `http://localhost:${config.port}`,
      ]
    : config.frontendUrl;

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    pingInterval: 10000,
    pingTimeout: 5000,
  });

  ioInstance = io;

  // Socket authentication middleware
  io.use(async (socket, next) => {
    try {
      const cookieHeader = socket.handshake.headers.cookie;
      let token: string | undefined;

      if (cookieHeader) {
        const parsed = cookie.parse(cookieHeader);
        token = parsed[config.cookieName];
      }

      if (!token && socket.handshake.auth?.token) {
        token = socket.handshake.auth.token;
      }

      if (!token) {
        return next(new Error('Authentication required for socket connection'));
      }

      const session = await prisma.session.findUnique({
        where: { token },
        include: {
          user: {
            select: { id: true, username: true, displayName: true, avatar: true },
          },
        },
      });

      if (!session || session.expiresAt < new Date()) {
        return next(new Error('Invalid or expired session'));
      }

      socket.data.user = session.user;
      next();
    } catch (err) {
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', socket => {
    const user = socket.data.user;

    // Join user-specific room
    socket.join(`user:${user.id}`);

    // Update presence to online
    io.emit(SOCKET_EVENTS.PRESENCE_CHANGE, {
      userId: user.id,
      status: 'online',
    });

    socket.on(SOCKET_EVENTS.JOIN_CHANNEL, async (channelId: string) => {
      try {
        const channel = await prisma.channel.findUnique({
          where: { id: channelId },
          include: { server: { include: { members: { where: { userId: user.id } } } } },
        });
        if (channel && channel.server.members.length > 0) {
          socket.join(`channel:${channelId}`);
        }
      } catch (_) {}
    });

    socket.on(SOCKET_EVENTS.LEAVE_CHANNEL, (channelId: string) => {
      socket.leave(`channel:${channelId}`);
    });

    socket.on('dm:join', async (dmId: string) => {
      try {
        const participant = await prisma.directParticipant.findFirst({
          where: { conversationId: dmId, userId: user.id },
        });
        if (participant) {
          socket.join(`dm:${dmId}`);
        }
      } catch (_) {}
    });

    socket.on('dm:leave', (dmId: string) => {
      socket.leave(`dm:${dmId}`);
    });

    socket.on(SOCKET_EVENTS.JOIN_SERVER, async (serverId: string) => {
      try {
        const member = await prisma.serverMember.findUnique({
          where: { serverId_userId: { serverId, userId: user.id } },
        });
        if (member) {
          socket.join(`server:${serverId}`);
        }
      } catch (_) {}
    });

    socket.on(SOCKET_EVENTS.LEAVE_SERVER, (serverId: string) => {
      socket.leave(`server:${serverId}`);
    });

    socket.on(SOCKET_EVENTS.TYPING_START, ({ channelId }: { channelId: string }) => {
      socket.to(`channel:${channelId}`).emit(SOCKET_EVENTS.USER_TYPING, {
        channelId,
        user: { id: user.id, displayName: user.displayName, username: user.username },
        isTyping: true,
      });
    });

    socket.on(SOCKET_EVENTS.TYPING_STOP, ({ channelId }: { channelId: string }) => {
      socket.to(`channel:${channelId}`).emit(SOCKET_EVENTS.USER_TYPING, {
        channelId,
        user: { id: user.id, displayName: user.displayName, username: user.username },
        isTyping: false,
      });
    });

    socket.on('dm:typing:start', ({ dmId }: { dmId: string }) => {
      socket.to(`dm:${dmId}`).emit(SOCKET_EVENTS.USER_TYPING, {
        dmId,
        channelId: dmId,
        user: { id: user.id, displayName: user.displayName, username: user.username },
        isTyping: true,
      });
    });

    socket.on('dm:typing:stop', ({ dmId }: { dmId: string }) => {
      socket.to(`dm:${dmId}`).emit(SOCKET_EVENTS.USER_TYPING, {
        dmId,
        channelId: dmId,
        user: { id: user.id, displayName: user.displayName, username: user.username },
        isTyping: false,
      });
    });

    socket.on(SOCKET_EVENTS.FOCUS_JOIN, async (roomId: string) => {
      try {
        const room = await prisma.focusRoom.findUnique({
          where: { id: roomId },
          include: { server: { include: { members: { where: { userId: user.id } } } } },
        });
        if (room && room.server.members.length > 0) {
          socket.join(`focus:${roomId}`);
        }
      } catch (_) {}
    });

    socket.on(SOCKET_EVENTS.FOCUS_LEAVE, (roomId: string) => {
      socket.leave(`focus:${roomId}`);
    });

    // WebRTC Voice Signaling Gateway
    setupVoiceSocket(io, socket);

    socket.on('disconnect', () => {
      io.emit(SOCKET_EVENTS.PRESENCE_CHANGE, {
        userId: user.id,
        status: 'offline',
      });
    });
  });

  return io;
}

export function getSocketIO(): SocketIOServer {
  if (!ioInstance) {
    throw new Error('Socket.IO not initialized');
  }
  return ioInstance;
}

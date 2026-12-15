import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { getSupabase } from '../config/supabase.ts';
import { verifyAdminToken } from '../middleware/auth.ts';

let ioInstance: SocketIOServer | null = null;

export function initSockets(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: true,
      credentials: true,
    },
  });

  io.on('connection', async (socket) => {
    const authToken = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';
    const trackingToken =
      typeof socket.handshake.auth?.trackingToken === 'string' ? socket.handshake.auth.trackingToken : '';

    if (authToken) {
      const admin = await verifyAdminToken(authToken);
      if (admin) {
        socket.join('admin');
        socket.data.admin = admin;
        socket.emit('socket:ready', { role: 'admin', adminName: admin.name });
      } else {
        socket.emit('socket:unauthorized', { message: 'Invalid admin token' });
      }
    }

    if (trackingToken) {
      try {
        const { data: exists } = await getSupabase()
          .from('orders')
          .select('id')
          .eq('tracking_token', trackingToken)
          .maybeSingle();
        if (exists) {
          socket.join(`track:${trackingToken}`);
          socket.emit('socket:ready', { role: 'customer', trackingToken });
        }
      } catch {
        // ignore transient lookup failures
      }
    }

    socket.on('track:join', async (token: unknown) => {
      if (typeof token !== 'string' || token.length < 16) return;
      try {
        const { data: exists } = await getSupabase()
          .from('orders')
          .select('id')
          .eq('tracking_token', token)
          .maybeSingle();
        if (exists) {
          socket.join(`track:${token}`);
          socket.emit('track:joined', { trackingToken: token });
        }
      } catch {
        // ignore transient lookup failures
      }
    });
  });

  ioInstance = io;
  return io;
}

export function getIO(): SocketIOServer | null {
  return ioInstance;
}

export function broadcastOrderUpdate(
  order: { tracking_token: string } & Record<string, unknown>,
  eventName = 'order:updated'
): void {
  if (!ioInstance) return;
  ioInstance.to('admin').emit(eventName, order);
  if (order.tracking_token) {
    ioInstance.to(`track:${order.tracking_token}`).emit(eventName, order);
  }
}

export function broadcastTableUpdate(tableId: number): void {
  if (!ioInstance) return;
  ioInstance.to('admin').emit('table:updated', { tableId });
}

export function broadcastPaymentUpdate(order: { tracking_token: string } & Record<string, unknown>): void {
  if (!ioInstance) return;
  ioInstance.to('admin').emit('payment:updated', order);
  if (order.tracking_token) {
    ioInstance.to(`track:${order.tracking_token}`).emit('payment:updated', order);
  }
}

export function broadcastTableAlert(
  alert: Record<string, unknown>,
  eventName: 'table:alert' | 'table:alert-resolved' = 'table:alert'
): void {
  if (!ioInstance) return;
  ioInstance.to('admin').emit(eventName, alert);
}


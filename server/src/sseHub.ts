import type { Response } from 'express';
import type { HomeState } from '@smart-home/shared';

const MAX_SSE_CLIENTS_PER_SESSION = 20;
const MAX_SSE_CLIENTS_TOTAL = 200;
const MAX_SSE_BUFFER_BYTES = 256 * 1024;

export class SseHub {
  private readonly clientsBySession = new Map<string, Set<Response>>();

  canAccept(sessionId: string): boolean {
    const sessionClients = this.clientsBySession.get(sessionId);
    if (sessionClients && sessionClients.size >= MAX_SSE_CLIENTS_PER_SESSION) {
      return false;
    }
    return this.getTotalClients() < MAX_SSE_CLIENTS_TOTAL;
  }

  add(sessionId: string, client: Response): void {
    let clients = this.clientsBySession.get(sessionId);
    if (!clients) {
      clients = new Set<Response>();
      this.clientsBySession.set(sessionId, clients);
    }
    clients.add(client);
  }

  remove(sessionId: string, client: Response): void {
    const clients = this.clientsBySession.get(sessionId);
    if (!clients) return;
    clients.delete(client);
    if (clients.size === 0) {
      this.clientsBySession.delete(sessionId);
    }
  }

  hasActiveClients(sessionId: string): boolean {
    const clients = this.clientsBySession.get(sessionId);
    return clients !== undefined && clients.size > 0;
  }

  getActiveSessionIds(): Set<string> {
    return new Set<string>(this.clientsBySession.keys());
  }

  write(sessionId: string, client: Response, payload: string): void {
    if (client.writableEnded || client.destroyed) {
      this.remove(sessionId, client);
      return;
    }
    if (client.writableLength > MAX_SSE_BUFFER_BYTES) {
      this.remove(sessionId, client);
      client.destroy();
      return;
    }
    try {
      client.write(payload);
    } catch {
      this.remove(sessionId, client);
    }
  }

  broadcast(state: HomeState, sessionId: string): void {
    const clients = this.clientsBySession.get(sessionId);
    if (!clients) return;
    const payload = `data: ${JSON.stringify(state)}\n\n`;
    for (const client of clients) {
      this.write(sessionId, client, payload);
    }
  }

  sendKeepAlive(onActiveSession?: (sessionId: string) => void): void {
    for (const [sessionId, clients] of this.clientsBySession.entries()) {
      for (const client of clients) {
        this.write(sessionId, client, ': keep-alive\n\n');
      }
      if (this.hasActiveClients(sessionId)) {
        onActiveSession?.(sessionId);
      }
    }
  }

  closeAll(): void {
    for (const clients of this.clientsBySession.values()) {
      for (const client of clients) {
        client.end();
      }
    }
    this.clientsBySession.clear();
  }

  private getTotalClients(): number {
    let total = 0;
    for (const clients of this.clientsBySession.values()) {
      total += clients.size;
    }
    return total;
  }
}

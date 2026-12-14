export interface SocketLike {
  send(data: string): unknown;
}

export class Hub {
  private clients = new Set<SocketLike>();

  add(socket: SocketLike): void {
    this.clients.add(socket);
  }

  remove(socket: SocketLike): void {
    this.clients.delete(socket);
  }

  get size(): number {
    return this.clients.size;
  }

  broadcast(message: unknown): void {
    if (this.clients.size === 0) return;
    const payload = typeof message === "string" ? message : JSON.stringify(message);
    for (const client of this.clients) {
      try {
        client.send(payload);
      } catch {
        this.clients.delete(client);
      }
    }
  }
}

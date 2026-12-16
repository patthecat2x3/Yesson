import { Server as HocuspocusServer, type Hocuspocus } from '@hocuspocus/server';

export function createRealtimeServer(): Hocuspocus {
  return HocuspocusServer.configure({
    name: 'yesson-hocuspocus',
    quiet: true,
  });
}

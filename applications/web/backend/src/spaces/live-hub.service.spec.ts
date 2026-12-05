import { MessageEvent } from '@nestjs/common';
import { LiveHubService } from './live-hub.service';

describe('LiveHubService', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('shares one loop between viewers of a lot and stops when they leave', async () => {
    const prisma = {
      cameras: { findMany: jest.fn().mockResolvedValue([{ id: 'cam-1' }, { id: 'cam-2' }]) },
    };
    const inference = {
      readLive: jest.fn().mockImplementation((id: string) => Promise.resolve({ camera_id: id, slots: [] })),
    };
    const hub = new LiveHubService(prisma as any, inference as any);

    const a: MessageEvent[] = [];
    const b: MessageEvent[] = [];
    const subA = hub.watch('space-1').subscribe((e) => a.push(e));
    const subB = hub.watch('space-1').subscribe((e) => b.push(e));
    await sleep(200);

    // one round: each camera read once, both viewers get both results
    expect(inference.readLive).toHaveBeenCalledTimes(2);
    expect(a.map((e) => (e.data as { camera_id: string }).camera_id)).toEqual(['cam-1', 'cam-2']);
    expect(b).toEqual(a);

    subA.unsubscribe();
    subB.unsubscribe();
    await sleep(1300);
    const calls = inference.readLive.mock.calls.length;
    await sleep(1200);
    expect(inference.readLive.mock.calls.length).toBe(calls);
  });

  it('sends a camera error and keeps going with the next camera', async () => {
    const prisma = {
      cameras: { findMany: jest.fn().mockResolvedValue([{ id: 'cam-1' }, { id: 'cam-2' }]) },
    };
    const inference = {
      readLive: jest.fn().mockImplementation((id: string) =>
        id === 'cam-1' ? Promise.reject(new Error('AI 503')) : Promise.resolve({ camera_id: id, slots: [] }),
      ),
    };
    const hub = new LiveHubService(prisma as any, inference as any);
    const events: MessageEvent[] = [];
    const sub = hub.watch('space-1').subscribe((e) => events.push(e));
    await sleep(200);
    sub.unsubscribe();

    expect(events[0]).toMatchObject({ type: 'camera-error', data: { camera_id: 'cam-1', error: 'AI 503' } });
    expect(events[1]).toMatchObject({ type: 'camera', data: { camera_id: 'cam-2' } });
  });
});

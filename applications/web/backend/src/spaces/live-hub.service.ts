import { Injectable, Logger, MessageEvent } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { InferenceSchedulerService } from './inference-scheduler.service';

// pause between two rounds over a lot's cameras
const ROUND_GAP_MS = 1000;

type Lot = { events: Subject<MessageEvent>; viewers: number; running: boolean };

/**
 * Live view of a lot. While at least one viewer is connected, one loop reads every camera of the
 * lot in turn and sends each result to all viewers of that lot; it stops when the last one leaves.
 */
@Injectable()
export class LiveHubService {
  private readonly logger = new Logger(LiveHubService.name);
  private lots = new Map<string, Lot>();

  constructor(
    private prisma: PrismaService,
    private inference: InferenceSchedulerService,
  ) { }

  watch(spaceId: string): Observable<MessageEvent> {
    return new Observable<MessageEvent>((viewer) => {
      const lot = this.lots.get(spaceId) ?? { events: new Subject<MessageEvent>(), viewers: 0, running: false };
      this.lots.set(spaceId, lot);
      const sub = lot.events.subscribe(viewer);
      lot.viewers++;
      if (!lot.running) void this.run(spaceId, lot);
      return () => {
        sub.unsubscribe();
        lot.viewers--;
      };
    });
  }

  private async run(spaceId: string, lot: Lot) {
    lot.running = true;
    try {
      while (lot.viewers > 0) {
        const cameras = await this.prisma.cameras.findMany({
          where: { space_id: spaceId, deleted_at: null },
          select: { id: true },
          orderBy: { sort_order: 'asc' },
        });
        for (const camera of cameras) {
          if (lot.viewers === 0) break;
          try {
            const result = await this.inference.readLive(camera.id);
            if (result) lot.events.next({ type: 'camera', data: { ...result, read_at: new Date().toISOString() } });
          } catch (e) {
            const error = e instanceof Error ? e.message : String(e);
            lot.events.next({ type: 'camera-error', data: { camera_id: camera.id, error } });
          }
        }
        if (!cameras.length) lot.events.next({ type: 'no-cameras', data: { space_id: spaceId } });
        await new Promise((r) => setTimeout(r, ROUND_GAP_MS));
      }
    } catch (e) {
      this.logger.warn(`Live view of ${spaceId} stopped: ${e instanceof Error ? e.message : e}`);
    } finally {
      lot.running = false;
      if (lot.viewers === 0) this.lots.delete(spaceId);
    }
  }
}

import { ConfigService } from '@nestjs/config';
import { InferenceSchedulerService, combineReads } from './inference-scheduler.service';

describe('InferenceSchedulerService.analyseCamera', () => {
  const camera = {
    id: 'cam-1',
    space_id: 'space-1',
    frame_key: 'camera-frames/cam-1.jpg',
    slots: [
      { id: 'slot-a', bbox: { x1: 0.1, y1: 0.5, x2: 0.2, y2: 0.7 } },
      { id: 'slot-b', bbox: { x1: 0.3, y1: 0.5, x2: 0.4, y2: 0.7 } },
      { id: 'slot-c', bbox: { x1: 0.5, y1: 0.5, x2: 0.6, y2: 0.7 } },
      { id: 'slot-no-box', bbox: null },
    ],
  };
  const aiSlots = [
    {
      slot_id: 'slot-a',
      prediction: { label: 'occupied', confidence: 0.99 },
      plates: [{ text_en: 'Dhaka Metro Ga 21-8842', confidence: 0.9 }],
    },
    {
      slot_id: 'slot-b',
      prediction: { label: 'occupied', confidence: 0.99 },
      plates: [{ text_en: 'Dhaka Metro Ga 33-1576', confidence: 0.9 }],
    },
    {
      slot_id: 'slot-c',
      prediction: { label: 'empty', confidence: 0.98 },
      plates: [],
    },
  ];

  let prisma: any;
  let fetchMock: jest.Mock;
  let service: InferenceSchedulerService;

  beforeEach(() => {
    prisma = {
      cameras: { findFirst: jest.fn().mockResolvedValue(camera) },
      bookings: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'b1', slot_id: 'slot-a', vehicle_plate: 'ঢাকা মেট্রো গ ২১-৮৮৪২' },
        ]),
      },
      parking_slots: { update: jest.fn().mockResolvedValue({}) },
    };
    fetchMock = jest
      .fn()
      .mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ slots: aiSlots }),
      });
    global.fetch = fetchMock;
    const config = {
      get: (_k: string, d?: string) => d,
    } as unknown as ConfigService;
    service = new InferenceSchedulerService(prisma, config);
  });

  it('sends the slot boxes and updates each slot', async () => {
    const updated = await service.analyseCamera('cam-1', Buffer.from('jpeg'));
    expect(updated).toBe(3);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain(
      '/api/v1/inference/frame?space_id=space-1&camera_id=cam-1',
    );
    const sent = JSON.parse((init.body as FormData).get('slots') as string);
    expect(sent.map((s: { slot_id: string }) => s.slot_id)).toEqual([
      'slot-a',
      'slot-b',
      'slot-c',
    ]);

    const data = Object.fromEntries(
      prisma.parking_slots.update.mock.calls.map(([arg]: any) => [
        arg.where.id,
        arg.data,
      ]),
    );
    expect(data['slot-a']).toMatchObject({
      occupied: true,
      plate_text: 'Dhaka Metro Ga 21-8842',
      plate_check: 'match',
    });
    expect(data['slot-a'].confidence_score).toBeUndefined();
    expect(data['slot-b']).toMatchObject({
      occupied: true,
      confidence_score: 0.99,
      plate_check: 'no_booking',
    });
    expect(data['slot-c']).toMatchObject({
      occupied: false,
      plate_text: null,
      plate_check: null,
    });
  });

  it('reads a camera without a picture from the demo video', async () => {
    prisma.cameras.findFirst.mockResolvedValueOnce({ ...camera, frame_key: null });
    expect(await service.analyseCamera('cam-1')).toBe(3);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/v1/inference/video-frame');
    expect(JSON.parse(init.body as string).slots).toHaveLength(3);
  });

  it('does nothing without a picture when the demo video is off, or without boxes', async () => {
    const off = new InferenceSchedulerService(prisma, {
      get: (k: string, d?: string) => (k === 'DEMO_VIDEO' ? 'false' : d),
    } as unknown as ConfigService);
    prisma.cameras.findFirst.mockResolvedValueOnce({ ...camera, frame_key: null });
    expect(await off.analyseCamera('cam-1')).toBe(0);
    prisma.cameras.findFirst.mockResolvedValueOnce({
      ...camera,
      slots: [{ id: 'x', bbox: null }],
    });
    expect(await service.analyseCamera('cam-1', Buffer.from('jpeg'))).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('InferenceSchedulerService.runCycle', () => {
  const config = { get: (_k: string, d?: string) => d } as unknown as ConfigService;
  const makePrisma = (locked: boolean) => ({
    $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>) =>
      work({ $queryRaw: jest.fn().mockResolvedValue([{ locked }]) }),
    ),
    parking_spaces: { findMany: jest.fn().mockResolvedValue([]) },
    cameras: { findMany: jest.fn().mockResolvedValue([]) },
  });

  it('runs the cycle when it gets the lock', async () => {
    const prisma = makePrisma(true);
    await new InferenceSchedulerService(prisma as any, config).runCycle();
    expect(prisma.parking_spaces.findMany).toHaveBeenCalled();
  });

  it('skips the cycle when another server holds the lock', async () => {
    const prisma = makePrisma(false);
    await new InferenceSchedulerService(prisma as any, config).runCycle();
    expect(prisma.parking_spaces.findMany).not.toHaveBeenCalled();
  });
});

describe('InferenceSchedulerService camera reads', () => {
  it('reads at most three cameras at a time and every camera once', async () => {
    const ids = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
    const prisma = {
      $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>) =>
        work({ $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]) }),
      ),
      parking_spaces: { findMany: jest.fn().mockResolvedValue([]) },
      cameras: { findMany: jest.fn().mockResolvedValue(ids.map((id) => ({ id }))) },
    };
    const service = new InferenceSchedulerService(prisma as any, {
      get: (_k: string, d?: string) => d,
    } as unknown as ConfigService);
    let active = 0;
    let peak = 0;
    const seen: string[] = [];
    jest.spyOn(service, 'analyseCamera').mockImplementation(async (id: string) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      seen.push(id);
      if (id === 'c2') throw new Error('camera down');
      return 1;
    });
    await service.runCycle();
    expect(peak).toBe(3);
    expect(seen.sort()).toEqual(ids);
  });
});

describe('InferenceSchedulerService stream cameras', () => {
  it('reads a stream camera through the stream route and saves its slots', async () => {
    const prisma = {
      cameras: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cam-1',
          space_id: 'space-1',
          frame_key: null,
          source_type: 'rtsp',
          rtsp_url: 'https://media.example/cam1/index.m3u8',
          slots: [{ id: 'slot-a', bbox: { x1: 0.1, y1: 0.5, x2: 0.2, y2: 0.7 } }],
        }),
      },
      bookings: { findMany: jest.fn().mockResolvedValue([]) },
      parking_slots: { update: jest.fn().mockResolvedValue({}) },
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({ slots: [{ slot_id: 'slot-a', prediction: { label: 'empty', confidence: 0.97 }, plates: [] }] }),
    });
    global.fetch = fetchMock;
    const service = new InferenceSchedulerService(prisma as any, {
      get: (_k: string, d?: string) => d,
    } as unknown as ConfigService);

    expect(await service.analyseCamera('cam-1')).toBe(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/v1/inference/stream-frame');
    expect(JSON.parse(init.body as string).stream_url).toBe('https://media.example/cam1/index.m3u8');
    expect(prisma.parking_slots.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'slot-a' }, data: expect.objectContaining({ occupied: false }) }),
    );
  });
});

describe('combineReads', () => {
  const read = (label: string, confidence: number, plate?: string) => ({
    slot_id: 's1',
    prediction: { label, confidence },
    plates: plate ? [{ text_en: plate, confidence: 0.9 }] : [],
  });

  it('keeps the label most reads agree on, with their average confidence', () => {
    const [r] = combineReads([[read('occupied', 0.93)], [read('empty', 0.99)], [read('empty', 0.95)]]);
    expect(r.prediction).toEqual({ label: 'empty', confidence: 0.97 });
    expect(r.plates).toEqual([]);
  });

  it('keeps the plate read most often, the longest one on a tie', () => {
    const most = combineReads([
      [read('occupied', 1, 'Dhaka Metro 21-8842')],
      [read('occupied', 1, 'Dhaka Metro Kha 21-8842')],
      [read('occupied', 1, 'Dhaka Metro Kha 21-8842')],
    ]);
    expect(most[0].plates?.[0].text_en).toBe('Dhaka Metro Kha 21-8842');
    const tie = combineReads([[read('occupied', 1, 'Dhaka Metro 21-8842')], [read('occupied', 1, 'Dhaka Metro Kha 21-8842')]]);
    expect(tie[0].plates?.[0].text_en).toBe('Dhaka Metro Kha 21-8842');
  });
});

describe('InferenceSchedulerService.readLive', () => {
  it('combines recent live reads, compares them with what is saved and saves nothing', async () => {
    const prisma = {
      cameras: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cam-1',
          space_id: 'space-1',
          frame_key: null,
          source_type: 'rtsp',
          rtsp_url: 'https://media.example/cam1/index.m3u8',
          slots: [
            { id: 'slot-a', slot_label: 'A1', bbox: { x1: 0.1, y1: 0.5, x2: 0.2, y2: 0.7 }, occupied: true, plate_text: 'Dhaka Metro Kha 21-8842', plate_check: 'no_booking', last_updated: new Date() },
            { id: 'slot-b', slot_label: 'A2', bbox: { x1: 0.3, y1: 0.5, x2: 0.4, y2: 0.7 }, occupied: false, plate_text: null, plate_check: null, last_updated: new Date() },
          ],
        }),
      },
      bookings: { findMany: jest.fn().mockResolvedValue([]) },
      parking_slots: { update: jest.fn() },
    };
    const reads = [
      [{ slot_id: 'slot-a', prediction: { label: 'occupied', confidence: 1 }, plates: [{ text_en: 'Dhaka Metro 21-8842' }] },
       { slot_id: 'slot-b', prediction: { label: 'occupied', confidence: 0.99 }, plates: [{ text_en: 'Dhaka Metro Ga 33-1576' }] }],
      [{ slot_id: 'slot-a', prediction: { label: 'occupied', confidence: 1 }, plates: [{ text_en: 'Dhaka Metro Kha 21-8842' }] },
       { slot_id: 'slot-b', prediction: { label: 'occupied', confidence: 0.98 }, plates: [{ text_en: 'Dhaka Metro Ga 33-1576' }] }],
    ];
    let call = 0;
    global.fetch = jest.fn().mockImplementation(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ slots: reads[call++] }) }),
    );
    const service = new InferenceSchedulerService(prisma as any, {
      get: (_k: string, d?: string) => d,
    } as unknown as ConfigService);

    await service.readLive('cam-1');
    const live = await service.readLive('cam-1');

    expect(live).toMatchObject({ source: 'stream', reads: 2 });
    const [a, b] = live!.slots;
    expect(a).toMatchObject({ slot_label: 'A1', live: { occupied: true, plate_text: 'Dhaka Metro Kha 21-8842' }, differs: false });
    expect(b).toMatchObject({ slot_label: 'A2', live: { occupied: true }, saved: { occupied: false }, differs: true });
    expect(prisma.parking_slots.update).not.toHaveBeenCalled();
  });
});

describe('InferenceSchedulerService.readLive plates', () => {
  it('does not count one missing letter as a difference, but a different car as one', async () => {
    const saved = (plate: string) => ({
      id: 'slot-a', slot_label: 'A1', bbox: { x1: 0.1, y1: 0.5, x2: 0.2, y2: 0.7 },
      occupied: true, plate_text: plate, plate_check: 'no_booking', last_updated: new Date(),
    });
    const run = async (savedPlate: string, livePlate: string) => {
      const prisma = {
        cameras: { findFirst: jest.fn().mockResolvedValue({ id: 'cam-1', space_id: 'space-1', frame_key: null, source_type: 'rtsp', rtsp_url: 'https://media.example/cam1/index.m3u8', slots: [saved(savedPlate)] }) },
        bookings: { findMany: jest.fn().mockResolvedValue([]) },
      };
      global.fetch = jest.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ slots: [{ slot_id: 'slot-a', prediction: { label: 'occupied', confidence: 1 }, plates: [{ text_en: livePlate }] }] }) });
      const service = new InferenceSchedulerService(prisma as any, { get: (_k: string, d?: string) => d } as unknown as ConfigService);
      return (await service.readLive('cam-1'))!.slots[0].differs;
    };
    expect(await run('Dhaka Metro Kha 21-8842', 'Dhaka Metro 21-8842')).toBe(false);
    expect(await run('Dhaka Metro Kha 21-8842', 'Dhaka Metro Ga 33-1576')).toBe(true);
  });
});

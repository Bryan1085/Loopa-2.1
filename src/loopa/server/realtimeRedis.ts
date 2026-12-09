import Redis from 'ioredis';

export interface RealtimeRedis {
  publisher: Redis;
  subscriber: Redis;
}

export function createRealtimeRedis(): RealtimeRedis | null {
  const url = process.env.REDIS_URL;
  if (!url) {
    if (process.env.VERCEL === '1') {
      throw new Error('REDIS_URL debe estar configurada para la sincronización en Vercel.');
    }
    return null;
  }

  const publisher = new Redis(url, { maxRetriesPerRequest: 1 });
  return {
    publisher,
    subscriber: publisher.duplicate({ maxRetriesPerRequest: 1 }),
  };
}

export async function closeRealtimeRedis(redis: RealtimeRedis | null): Promise<void> {
  if (!redis) return;
  await Promise.all([redis.publisher.quit(), redis.subscriber.quit()]);
}

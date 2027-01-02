import { describe, expect, it } from 'vitest';
import { enqueuePublishRequest } from './publish';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('enqueuePublishRequest', () => {
  it('sends requests for one page in order, even when the first is slow', async () => {
    const log: string[] = [];
    const send = (name: string, ms: number) => async () => {
      log.push(`start ${name}`);
      await wait(ms);
      log.push(`end ${name}`);
      return name;
    };
    const results = await Promise.all([
      enqueuePublishRequest('page-1', send('publish', 30)),
      enqueuePublishRequest('page-1', send('unpublish', 0)),
    ]);
    expect(results).toEqual(['publish', 'unpublish']);
    expect(log).toEqual(['start publish', 'end publish', 'start unpublish', 'end unpublish']);
  });

  it('keeps going after a failed request and does not hold up other pages', async () => {
    let finishSlow = () => {};
    const slow = enqueuePublishRequest(
      'page-1',
      () => new Promise<void>((_resolve, reject) => (finishSlow = () => reject(new Error('no')))),
    );
    const next = enqueuePublishRequest('page-1', async () => 'next');
    await expect(enqueuePublishRequest('page-2', async () => 'other')).resolves.toBe('other');
    finishSlow();
    await expect(slow).rejects.toThrow('no');
    await expect(next).resolves.toBe('next');
  });
});

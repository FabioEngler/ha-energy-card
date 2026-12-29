import type { calculate } from './power';

type Device = ReturnType<typeof calculate>['consumers'][number];
export const TOP_CONSUMERS = 2;

/**
 * Picks the largest running consumers for the diagram. A device keeps its place
 * until another one is clearly larger, so similar loads do not swap constantly.
 */
export class TopConsumers {
  private slots: (string | undefined)[] = [];

  reset() { this.slots = []; }

  update(consumers: Device[]): (Device | undefined)[] {
    const running = new Map<string, Device>();
    for (const device of consumers) if (!device.unavailable && device.power > 1 && !running.has(device.entity)) running.set(device.entity, device);
    const power = (entity?: string) => entity === undefined ? 0 : running.get(entity)?.power ?? 0;
    const slots = Array.from({ length: TOP_CONSUMERS }, (_, i) => power(this.slots[i]) ? this.slots[i] : undefined);
    const waiting = [...running.keys()].filter(entity => !slots.includes(entity)).sort((a, b) => power(b) - power(a));
    for (const entity of waiting) {
      const free = slots.indexOf(undefined);
      if (free >= 0) { slots[free] = entity; continue; }
      const smallest = slots.reduce((min, slot, i) => power(slot) < power(slots[min]) ? i : min, 0);
      if (power(entity) <= power(slots[smallest]) * 1.1 + 10) break;
      slots[smallest] = entity;
    }
    this.slots = slots;
    return slots.map(entity => entity === undefined ? undefined : running.get(entity));
  }
}

const SMOOTHING_MS = 2 * 60_000;
const MIN_POWER = 20;
const MAX_HOURS = 48;

/** Averages battery power, because a remaining time from raw readings would jump constantly. */
export class BatteryPowerAverage {
  private value: number | null = null;
  private time = 0;
  reset() { this.value = null; }
  /** Positive while discharging. */
  update(net: number | null, now: number): number | null {
    if (net === null || Math.abs(net) <= 1) this.value = null;
    else if (this.value === null || Math.sign(this.value) !== Math.sign(net)) this.value = net;
    else this.value = net + (this.value - net) * Math.exp(-Math.max(0, now - this.time) / SMOOTHING_MS);
    this.time = now;
    return this.value;
  }
}

/** Hours until full, or until the reserve is reached; `null` when no useful estimate exists. */
export function batteryRemaining(net: number | null, soc: number | null, capacityKwh?: number, reserve = 0) {
  if (net === null || soc === null || !capacityKwh || Math.abs(net) < MIN_POWER) return null;
  const charging = net < 0;
  const percent = charging ? 100 - soc : soc - reserve;
  const hours = percent / 100 * capacityKwh * 1000 / Math.abs(net);
  return hours > 0 && hours <= MAX_HOURS ? { charging, hours } : null;
}

/** Rounded to five minutes: finer steps would suggest a precision the estimate does not have. */
export function formatDuration(hours: number): string {
  const minutes = Math.max(5, Math.round(hours * 12) * 5);
  const h = Math.floor(minutes / 60), min = minutes % 60;
  return [h ? `${h} h` : '', min ? `${min} min` : ''].filter(Boolean).join(' ');
}

import { isFlowConfigured, isSolarConfigured, separateMeter, solarSources, type CardConfig, type Hass } from './power';

export const ENERGY_KEYS = ['solar', 'grid_import', 'grid_export', 'battery_charge', 'battery_discharge'] as const;
export type EnergyKey = typeof ENERGY_KEYS[number];
/** One meter or several, such as separate day and night tariff meters. */
export type EnergyConfig = Partial<Record<EnergyKey, string | string[]>>;

export const energyIds = (config: EnergyConfig | undefined, key: EnergyKey): string[] => [config?.[key] ?? []].flat().filter(Boolean);
export const allEnergyIds = (config?: EnergyConfig): string[] => [...new Set(ENERGY_KEYS.flatMap(key => energyIds(config, key)))];

/**
 * The meters of all plants stand in for a missing solar meter, but never only some of them.
 * A separate meter is often listed as a grid source too, but is not part of the home.
 */
export function energyMeters(config: CardConfig): EnergyConfig {
  const separate = separateMeter(config)?.energy;
  if (separate && energyIds(config.energy, 'grid_import').includes(separate)) {
    return energyMeters({ ...config, energy: { ...config.energy, grid_import: energyIds(config.energy, 'grid_import').filter(id => id !== separate) } });
  }
  const plants = solarSources(config);
  if (energyIds(config.energy, 'solar').length || !plants.length || plants.some(plant => !plant.energy)) return config.energy ?? {};
  return { ...config.energy, solar: plants.map(plant => plant.energy!) };
}

/** kWh since local midnight. A missing key is not loaded yet, `undefined` has no statistics. */
export type Changes = Record<string, number | undefined>;

export function energyToday(config: CardConfig, changes: Changes) {
  const energy = energyMeters(config);
  const values = {} as Record<EnergyKey, number | null>;
  for (const key of ENERGY_KEYS) {
    const parts = energyIds(energy, key).map(id => changes[id]);
    values[key] = parts.length && parts.every(part => typeof part === 'number') ? Math.max(0, parts.reduce<number>((sum, part) => sum + (part as number), 0)) : null;
  }
  const has = (key: EnergyKey) => energyIds(energy, key).length > 0;
  const solar = isSolarConfigured(config), grid = isFlowConfigured(config.grid), battery = isFlowConfigured(config.battery);
  // Every flow shown as live power needs its meter, and so does the opposite direction
  // of a configured one, or the home total would be wrong.
  const required: Record<EnergyKey, boolean> = {
    solar, grid_import: grid || has('grid_export'),
    battery_charge: battery || has('battery_discharge'), battery_discharge: battery || has('battery_charge'),
    grid_export: Boolean(config.grid?.export_entity) || (Boolean(config.grid?.entity) && (solar || battery)),
  };
  const missing = ENERGY_KEYS.filter(key => required[key] && !has(key));
  const complete = !missing.length && ENERGY_KEYS.every(key => !has(key) || values[key] !== null);
  const of = (key: EnergyKey) => values[key] ?? 0;
  const home = complete ? Math.max(0, of('solar') + of('grid_import') + of('battery_discharge') - of('grid_export') - of('battery_charge')) : null;
  const ratio = (part: number, whole: number) => whole > 0 ? Math.min(1, Math.max(0, part / whole)) : null;
  return {
    values, home, missing,
    configured: ENERGY_KEYS.filter(has),
    selfSufficiency: home !== null && has('grid_import') ? ratio(home - of('grid_import'), home) : null,
    selfConsumption: values.solar !== null && values.grid_export !== null ? ratio(values.solar - values.grid_export, values.solar) : null,
  };
}

const INTERVAL = 5 * 60_000;
// Home Assistant compiles short-term statistics shortly after every full five minutes.
const COMPILE_DELAY = 30_000;
const RETRY = 30_000;

/** Reads today's meter changes from the recorder while the card is on a visible page. */
export class EnergyStatistics {
  private hass?: Hass;
  private ids: string[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private connected = false;
  private request = 0;
  private loadedAt = -Infinity;
  constructor(private readonly changed: (changes: Changes) => void) {}

  connect() {
    this.connected = true;
    document.addEventListener('visibilitychange', this.pageVisibilityChanged);
  }
  disconnect() {
    this.connected = false;
    this.stop();
    this.ids = [];
    document.removeEventListener('visibilitychange', this.pageVisibilityChanged);
  }
  sync(hass: Hass, ids: string[]) {
    const reconnected = this.hass?.connected === false && hass.connected !== false;
    const sameIds = ids.length === this.ids.length && ids.every((id, i) => id === this.ids[i]);
    this.hass = hass;
    if (!this.connected || (sameIds && !reconnected)) return;
    this.ids = ids;
    this.stop();
    if (ids.length) void this.load();
  }
  private stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
    // Answers to earlier requests no longer apply.
    this.request++;
  }
  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; if (!document.hidden) void this.load(); }, delay);
  }
  private pageVisibilityChanged = () => {
    if (!document.hidden && this.ids.length && (this.timer === undefined || Date.now() - this.loadedAt > INTERVAL)) void this.load();
  };
  private async load() {
    const { hass, ids } = this;
    const request = ++this.request;
    try {
      if (!hass?.callWS) return;
      const [metadata, ...results] = await Promise.all([
        hass.callWS<{ statistic_id: string; has_sum?: boolean }[]>({ type: 'recorder/get_statistics_metadata', statistic_ids: ids }),
        ...ids.map(id => hass.callWS!<{ change?: number | null }>({
          type: 'recorder/statistic_during_period', statistic_id: id, calendar: { period: 'day' }, types: ['change'], units: { energy: 'kWh' },
        })),
      ]);
      const meters = new Set(metadata.filter(item => item.has_sum).map(item => item.statistic_id));
      if (request !== this.request) return;
      // No change means nothing was recorded today, as with inverters that are off at night.
      this.loadedAt = Date.now();
      this.changed(Object.fromEntries(ids.map((id, i) => [id, meters.has(id) ? results[i].change ?? 0 : undefined])));
      this.schedule(INTERVAL - Date.now() % INTERVAL + COMPILE_DELAY);
    } catch {
      // Offline or the recorder is still starting: keep the last values and retry.
      if (request === this.request) this.schedule(RETRY);
    }
  }
}

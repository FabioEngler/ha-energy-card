import type { ColorKey } from './colors';
import type { EnergyConfig } from './energy';
import { localizer, type Localizer } from './i18n';
export interface EntityState { state: string; attributes: { unit_of_measurement?: string; [key: string]: unknown } }
export interface Hass { states: Record<string, EntityState>; connected?: boolean; config?: unknown; entities?: Record<string, unknown>;
  language?: string; locale?: { language?: string; number_format?: string };
  callWS?<T>(message: { type: string; [key: string]: unknown }): Promise<T>;
  [key: string]: unknown }
export interface FlowConfig { entity?: string; import_entity?: string; export_entity?: string; invert?: boolean }
export interface Consumer { entity: string; name?: string; icon?: string; color?: string }
/** One of several solar plants. `energy` is its meter in kWh, `peak` its size in kWp. */
export interface SolarSource { entity: string; name?: string; color?: string; energy?: string; peak?: number }
/** A device with its own grid connection, which the home's grid sensor does not see. */
export interface SeparateMeter { entity?: string; name?: string; icon?: string; color?: string; energy?: string }
export interface CardConfig {
  type: string; title?: string; solar_entity?: string; solar_sources?: SolarSource[]; grid?: FlowConfig; battery?: FlowConfig;
  battery_soc_low?: number; battery_soc_high?: number;
  battery_soc_entity?: string; consumers?: Consumer[]; sort_by_power?: boolean; animation?: boolean;
  colors?: Partial<Record<ColorKey,string>>;
  animation_power_max?: number;
  layout?: 'normal' | 'compact';
  show_header?: boolean; show_sources?: boolean; show_consumers?: boolean; show_energy?: boolean; show_top_consumers?: boolean; show_solar?: boolean;
  energy?: EnergyConfig;
  separate_meter?: SeparateMeter; show_separate_meter?: boolean;
  /** Usable capacity in kWh and the share in % that is never discharged. */
  battery_capacity?: number; battery_reserve?: number;
}
const WATTS_PER_UNIT: Record<string, number> = { mW: .001, W: 1, kW: 1000, MW: 1_000_000 };
export const POWER_UNITS = Object.keys(WATTS_PER_UNIT);
export const isPowerUnit = (unit?: string) => unit !== undefined && Object.hasOwn(WATTS_PER_UNIT, unit);
// All calculations use watts. Source readings must remain unknown when invalid.
export function watts(hass: Hass, entity?: string): number | null {
  if (!entity) return 0;
  const s = hass.states[entity];
  if (!s || !s.state.trim() || !Number.isFinite(Number(s.state))) return null;
  const unit = s.attributes.unit_of_measurement;
  if (unit === undefined || !isPowerUnit(unit)) return null;
  return Number(s.state) * WATTS_PER_UNIT[unit];
}
export function flow(hass: Hass, config?: FlowConfig) {
  if (config?.entity) {
    const raw = watts(hass, config.entity);
    if (raw === null) return null;
    const n = raw * (config.invert ? -1 : 1);
    return { incoming: Math.max(0, n), outgoing: Math.max(0, -n) };
  }
  const incoming = watts(hass, config?.import_entity);
  const outgoing = watts(hass, config?.export_entity);
  if (incoming === null || outgoing === null) return null;
  return { incoming: Math.max(0, incoming), outgoing: Math.max(0, outgoing) };
}
export const isFlowConfigured = (config?: FlowConfig) => Boolean(config?.entity || config?.import_entity || config?.export_entity);
/** Listed plants replace the single solar sensor, so a total is never counted twice. */
export const solarSources = (config: CardConfig): SolarSource[] =>
  (config.solar_sources ?? []).filter((source, i, all) => source.entity && all.findIndex(s => s.entity === source.entity) === i);
export const isSolarConfigured = (config: CardConfig) => Boolean(config.solar_entity) || solarSources(config).length > 0;
/** Night and twilight, when small inverters lack the power to report anything. */
export function isSunLow(hass: Hass) {
  const sun = hass.states['sun.sun'];
  return sun?.state === 'below_horizon' || (typeof sun?.attributes.elevation === 'number' && sun.attributes.elevation < 10);
}
export const separateMeter = ({ separate_meter: meter }: CardConfig) => meter?.entity ? { ...meter, entity: meter.entity } : undefined;
/** Every entity whose state can change what the card shows. */
export function configuredEntities(config: CardConfig): string[] {
  const { grid, battery } = config;
  return [
    ...(solarSources(config).length ? solarSources(config).map(s => s.entity) : [config.solar_entity]), config.battery_soc_entity, separateMeter(config)?.entity,
    grid?.entity, grid?.import_entity, grid?.export_entity,
    battery?.entity, battery?.import_entity, battery?.export_entity,
    ...(config.consumers ?? []).map(c => c.entity),
  ].filter((entity): entity is string => Boolean(entity));
}
export function calculate(hass: Hass, config: CardConfig) {
  const separate = separateMeter(config);
  const separatePower = watts(hass, separate?.entity);
  // Supplied by the grid alone, so it takes no part in the home's balance.
  const meter = separate && { ...separate, power: separatePower === null ? null : Math.max(0, separatePower) };
  const plants = solarSources(config).map(source => {
    const value = watts(hass, source.entity);
    return { ...source, power: value !== null ? Math.max(0, value) : isSunLow(hass) ? 0 : null };
  });
  const solarValue = !plants.length ? watts(hass, config.solar_entity)
    : plants.reduce<number | null>((sum, plant) => sum === null || plant.power === null ? null : sum + plant.power, 0);
  const solar = solarValue === null ? null : Math.max(0, solarValue);
  const grid = flow(hass, config.grid);
  // Battery incoming means discharge into the home; outgoing means charging.
  const battery = flow(hass, config.battery);
  const balance = solar === null || !grid || !battery ? null : solar + grid.incoming + battery.incoming - grid.outgoing - battery.outgoing;
  const home = balance === null ? null : Math.max(0, balance);
  // Consumers can go offline (for example when a smart plug is switched off).
  // Treat their missing readings as zero without invalidating the home remainder.
  let consumers = (config.consumers ?? []).map(c => {
    const power = watts(hass, c.entity);
    return { ...c, power: power ?? 0, unavailable: power === null };
  });
  if (config.sort_by_power) consumers = [...consumers].sort((a, b) => b.power - a.power);
  const measured = consumers.reduce((sum, c) => sum + Math.max(0, c.power), 0);
  const other = home === null ? null : Math.max(0, home - measured);
  const mismatch = balance !== null && (balance < -1 || measured > balance + 1);
  const supply = (solar ?? 0) + (grid?.incoming ?? 0) + (battery?.incoming ?? 0);
  // Proportional allocation: the same source mix feeds home, charging, and export.
  const allSources: { key: 'solar' | 'grid' | 'battery'; configured: boolean; color: string; power: number }[] = home === null ? [] : [
    { key: 'solar', configured: isSolarConfigured(config), color: 'var(--ef-solar)', power: supply ? home * (solar ?? 0) / supply : 0 },
    { key: 'grid', configured: isFlowConfigured(config.grid), color: 'var(--ef-grid)', power: supply ? home * (grid?.incoming ?? 0) / supply : 0 },
    { key: 'battery', configured: isFlowConfigured(config.battery), color: 'var(--ef-battery)', power: supply ? home * (battery?.incoming ?? 0) / supply : 0 }
  ];
  const sources = allSources.filter(source => source.configured);
  return { solar, plants, meter, grid, battery, home, consumers, other, mismatch, sources };
}
export function formatPower(n: number | null, l: Localizer = localizer()): string {
  return n === null ? l.text('unavailable') : Math.abs(n) >= 1000 ? `${l.number(n / 1000, 2)} kW` : `${l.number(Math.round(n))} W`;
}

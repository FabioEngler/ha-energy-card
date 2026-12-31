import { allEnergyIds, ENERGY_KEYS, type EnergyConfig, type EnergyKey } from './energy';
import { isFlowConfigured, isPowerUnit, solarSources, type CardConfig, type Consumer, type FlowConfig, type Hass, type SolarSource } from './power';

export type SourceKind = 'solar' | 'grid' | 'battery';
export type Field = SourceKind | 'plants' | 'soc' | 'capacity' | 'energy' | 'consumers';
type Found = Pick<CardConfig, 'solar_entity' | 'solar_sources' | 'grid' | 'battery' | 'battery_soc_entity' | 'battery_capacity' | 'energy' | 'consumers'>;
export interface Suggestion { config: Found; ambiguous: SourceKind[] }

/** Both the current (`energy_sources`) and the newer (`sources`) energy dashboard format. */
interface PowerSensors { stat_rate?: string; stat_rate_inverted?: string; stat_rate_from?: string; stat_rate_to?: string }
interface EnergyMeters {
  stat_energy_from?: string | null; stat_energy_to?: string | null;
  stat_energy_from_grid?: string; stat_energy_from_solar?: string; stat_energy_to_home?: string; stat_energy_to_grid?: string;
}
interface EnergySource extends EnergyMeters {
  type: string; resource?: string; stat_rate?: string; stat_soc?: string;
  power_config?: PowerSensors; rate_config?: PowerSensors;
  capacity?: number; entity_capacity?: string;
  flow_from?: EnergyMeters[]; flow_to?: EnergyMeters[];
  power?: { stat_rate?: string; power_config?: PowerSensors }[];
}
interface EnergyDevice { stat_consumption?: string; resource?: string; stat_rate?: string; name?: string; included_in_stat?: string }
export interface EnergyPreferences {
  energy_sources?: EnergySource[]; device_consumption?: EnergyDevice[];
  sources?: EnergySource[]; devices?: EnergyDevice[];
}

const MAX_CONSUMERS = 10;
const KINDS: Record<string, SourceKind> = { solar: 'solar', production: 'solar', grid: 'grid', meter: 'grid', battery: 'battery', storage: 'battery' };
const isElectric = (item: { resource?: string }) => (item.resource ?? 'electricity') === 'electricity';
const isPower = (hass: Hass, id?: string): id is string => Boolean(id && isPowerUnit(hass.states[id]?.attributes.unit_of_measurement));

function flowOf(hass: Hass, source: { stat_rate?: string; power_config?: PowerSensors; rate_config?: PowerSensors }): FlowConfig | undefined {
  const sensors = source.rate_config ?? source.power_config ?? {};
  if (isPower(hass, sensors.stat_rate_from) && isPower(hass, sensors.stat_rate_to)) return { import_entity: sensors.stat_rate_from, export_entity: sensors.stat_rate_to };
  if (isPower(hass, sensors.stat_rate_inverted)) return { entity: sensors.stat_rate_inverted, invert: true };
  // Positive means grid import and battery discharge, exactly as in this card.
  const signed = [sensors.stat_rate, source.stat_rate].find(id => isPower(hass, id));
  return signed ? { entity: signed } : undefined;
}

const KWH_PER_UNIT: Record<string, number> = { Wh: .001, kWh: 1, MWh: 1000 };
function capacityOf(hass: Hass, id?: string): number {
  const state = id ? hass.states[id] : undefined;
  const value = state ? Number(state.state) * (KWH_PER_UNIT[state.attributes.unit_of_measurement ?? ''] ?? NaN) : NaN;
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}

export function fromEnergyDashboard(hass: Hass, prefs: EnergyPreferences): Suggestion {
  const config: Found = {};
  const flows: Record<SourceKind, FlowConfig[]> = { solar: [], grid: [], battery: [] };
  const counts: Record<SourceKind, number> = { solar: 0, grid: 0, battery: 0 };
  const plants: SolarSource[] = [];
  const charge: string[] = [];
  const capacities: number[] = [];
  const energy: Record<EnergyKey, string[]> = { solar: [], grid_import: [], grid_export: [], battery_charge: [], battery_discharge: [] };
  for (const source of (prefs.sources ?? prefs.energy_sources ?? []).filter(isElectric)) {
    const kind = Object.hasOwn(KINDS, source.type) ? KINDS[source.type] : undefined;
    if (!kind) continue;
    counts[kind]++;
    // Older grid entries keep their power sensors in a nested list.
    for (const part of source.power ?? [source]) {
      const flow = flowOf(hass, part);
      if (flow) flows[kind].push(flow);
      if (kind === 'solar' && flow?.entity && !flow.invert && !plants.some(p => p.entity === flow.entity)) {
        plants.push(source.stat_energy_from ? { entity: flow.entity, energy: source.stat_energy_from } : { entity: flow.entity });
      }
    }
    // Energy adds up, so several sources are fine here. "From" and "to" refer to the grid
    // and the battery as a whole, except for the battery's per-direction meters.
    const [into, out]: [EnergyKey?, EnergyKey?] = kind === 'solar' ? ['solar'] : kind === 'grid' ? ['grid_import', 'grid_export'] : ['battery_discharge', 'battery_charge'];
    const add = (key: EnergyKey | undefined, ids: (string | null | undefined)[]) => { if (key) for (const id of ids) if (id && !energy[key].includes(id)) energy[key].push(id); };
    for (const meters of [source, ...source.flow_from ?? [], ...source.flow_to ?? []]) {
      add(into, [meters.stat_energy_from, meters.stat_energy_to_home, meters.stat_energy_to_grid]);
      add(out, [meters.stat_energy_to, meters.stat_energy_from_grid, meters.stat_energy_from_solar]);
    }
    if (kind === 'battery') capacities.push(source.capacity ?? capacityOf(hass, source.entity_capacity));
    if (kind === 'battery' && source.stat_soc && hass.states[source.stat_soc]) charge.push(source.stat_soc);
  }
  // One power sensor for two inverters or batteries is only part of the power. Several grid
  // entries are usual, though: tariffs have separate meters but share one power sensor.
  // Several solar plants are fine as well once each of them has its own power sensor.
  const severalPlants = plants.length > 1 && plants.length === counts.solar;
  const ambiguous = (Object.keys(flows) as SourceKind[]).filter(kind => !(kind === 'solar' && severalPlants)).filter(kind => flows[kind].length > 1 || (kind !== 'grid' && flows[kind].length === 1 && counts[kind] > 1));
  const single = (kind: SourceKind) => flows[kind].length === 1 && !ambiguous.includes(kind);
  if (severalPlants) config.solar_sources = plants;
  else if (single('solar')) config.solar_entity = flows.solar[0].entity;
  if (single('grid')) config.grid = flows.grid[0];
  if (single('battery')) config.battery = flows.battery[0];
  if (charge.length === 1 && counts.battery === 1) config.battery_soc_entity = charge[0];
  if (capacities.length === 1 && capacities[0] > 0) config.battery_capacity = capacities[0];
  const meters: EnergyConfig = {};
  for (const key of ENERGY_KEYS) if (energy[key].length) meters[key] = energy[key].length === 1 ? energy[key][0] : energy[key];
  if (Object.keys(meters).length) config.energy = meters;
  const consumers: Consumer[] = [];
  const devices = (prefs.devices ?? prefs.device_consumption ?? []).filter(isElectric);
  // Devices behind another meter with a power sensor would be counted twice.
  const isIncluded = (device: EnergyDevice, seen = new Set<EnergyDevice>()): boolean => {
    const parent = device.included_in_stat ? devices.find(d => d.stat_consumption === device.included_in_stat) : undefined;
    if (!parent || seen.has(parent)) return false;
    return isPower(hass, parent.stat_rate) || isIncluded(parent, seen.add(parent));
  };
  for (const device of devices) {
    if (isIncluded(device) || !isPower(hass, device.stat_rate) || consumers.some(c => c.entity === device.stat_rate)) continue;
    consumers.push(device.name ? { entity: device.stat_rate, name: device.name } : { entity: device.stat_rate });
  }
  if (consumers.length) config.consumers = consumers.slice(0, MAX_CONSUMERS);
  return { config, ambiguous };
}

const GRID = /(^|[^a-z])(grid|netz(?!werk|teil|ger|stecker|schalter))|netz(bezug|einspeis)|smart_?meter/;
const GRID_IMPORT = /import|bezug|consum|from_grid/;
const GRID_EXPORT = /export|einspeis|feed|return|to_grid/;
const SOLAR = /solar|photovolta|(^|[^a-z])pv([^a-z]|$)/;
const NOT_SOLAR = /pump|verbrauch|consum|einspeis|export|lade|charg/;
// "battery" alone would also match phones and other battery powered devices.
const STORAGE = /speicher|powerwall|(home|house|haus|solar|pv|storage|inverter|wechselrichter)[ _]?(battery|batterie|akku)/;
// Acceptable for power in watts, but any window contact may be called "battery_..." in %.
const GENERIC_STORAGE = /sensor\.(battery|batterie)_/;
const HEAT = /wasser|water|puffer|heiz|heat|boiler/;
const DISCHARGE = /discharg|entlad/;
const CHARGE = /charg|lade|ladung/;
const NOT_LIVE = /forecast|prognose|today|heute|yesterday|gestern|max|peak|limit|average|mittel/;

/** Only unambiguous names are used; a wrong guess is worse than an empty field. */
export function fromNames(hass: Hass): Found {
  const sensors = Object.entries(hass.states).filter(([id]) => id.startsWith('sensor.'))
    .map(([id, state]) => ({ id, state, text: `${id} ${state.attributes.friendly_name ?? ''}`.toLowerCase() }))
    .filter(({ text }) => !NOT_LIVE.test(text));
  const power = sensors.filter(({ id, state }) => isPower(hass, id) && state.attributes.device_class === 'power');
  const only = (list: { id: string }[]) => list.length === 1 ? list[0].id : undefined;
  const pair = (list: typeof power, into: RegExp, out: RegExp): FlowConfig | undefined => {
    const incoming = only(list.filter(s => into.test(s.text) && !out.test(s.text)));
    const outgoing = only(list.filter(s => out.test(s.text)));
    if (incoming && outgoing) return { import_entity: incoming, export_entity: outgoing };
    const signed = only(list);
    return signed && !into.test(list[0].text) && !out.test(list[0].text) ? { entity: signed } : undefined;
  };
  const storage = power.filter(s => (STORAGE.test(s.text) || GENERIC_STORAGE.test(s.id)) && !HEAT.test(s.text));
  const grid = power.filter(s => GRID.test(s.text) && !storage.includes(s));
  // Some inverters call their own AC output "grid power".
  const inverterOutput = grid.some(s => s.id.endsWith('grid_power') && s.id.replace(/grid_power$/, 'pv_power') in hass.states)
    || power.some(s => s.id.includes('metering_power'));
  const config: Found = {
    solar_entity: only(power.filter(s => SOLAR.test(s.text) && !NOT_SOLAR.test(s.text) && !storage.includes(s) && !grid.includes(s))),
    grid: gridPair(),
    // Discharging supplies the home. "Discharge" also contains "charge", so test it first.
    battery: storagePair(storage),
    battery_soc_entity: only(sensors.filter(s => STORAGE.test(s.text) && !HEAT.test(s.text) && s.state.attributes.device_class === 'battery' && s.state.attributes.unit_of_measurement === '%')),
  };
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined));

  function gridPair(): FlowConfig | undefined {
    const found = pair(grid, GRID_IMPORT, GRID_EXPORT);
    return found?.entity && inverterOutput ? undefined : found;
  }
  function storagePair(list: typeof power): FlowConfig | undefined {
    const discharge = only(list.filter(s => DISCHARGE.test(s.text)));
    const charge = only(list.filter(s => CHARGE.test(s.text) && !DISCHARGE.test(s.text)));
    if (discharge && charge) return { import_entity: discharge, export_entity: charge };
    const signed = only(list);
    return signed && !CHARGE.test(list[0].text) ? { entity: signed } : undefined;
  }
}

export async function detectSensors(hass: Hass): Promise<Suggestion> {
  let dashboard: Suggestion = { config: {}, ambiguous: [] };
  try {
    const prefs = await hass.callWS?.<EnergyPreferences>({ type: 'energy/get_prefs' });
    if (prefs) dashboard = fromEnergyDashboard(hass, prefs);
  } catch { /* No energy dashboard configured. */ }
  const guessed = fromNames(hass);
  if (dashboard.ambiguous.includes('solar') || dashboard.config.solar_sources) delete guessed.solar_entity;
  if (dashboard.ambiguous.includes('grid')) delete guessed.grid;
  if (dashboard.ambiguous.includes('battery')) { delete guessed.battery; delete guessed.battery_soc_entity; }
  return { config: { ...guessed, ...dashboard.config }, ambiguous: dashboard.ambiguous };
}

/** Fill only what the user has not configured yet. */
export function mergeSuggestion(config: CardConfig, suggestion: Suggestion): { config: CardConfig; added: Field[]; ambiguous: SourceKind[] } {
  const { solar_entity, solar_sources, grid, battery, battery_soc_entity, battery_capacity, energy, consumers } = suggestion.config;
  const next = { ...config };
  const added: Field[] = [];
  const listed = solarSources(config).length > 0;
  // The breakdown takes over from a single sensor, whether that was one plant or the total.
  if (!listed && solar_sources?.length) { next.solar_sources = solar_sources; added.push('plants'); }
  if (!listed && !config.solar_entity && solar_entity) { next.solar_entity = solar_entity; added.push('solar'); }
  if (!isFlowConfigured(config.grid) && grid) { next.grid = grid; added.push('grid'); }
  if (!isFlowConfigured(config.battery) && battery) { next.battery = battery; added.push('battery'); }
  if (!config.battery_soc_entity && battery_soc_entity) { next.battery_soc_entity = battery_soc_entity; added.push('soc'); }
  if (config.battery_capacity === undefined && battery_capacity) { next.battery_capacity = battery_capacity; added.push('capacity'); }
  if (!allEnergyIds(config.energy).length && energy) { next.energy = energy; added.push('energy'); }
  if (!config.consumers?.length && consumers?.length) { next.consumers = consumers; added.push('consumers'); }
  const missing = { solar: !config.solar_entity && !listed, grid: !isFlowConfigured(config.grid), battery: !isFlowConfigured(config.battery) };
  return { config: next, added, ambiguous: suggestion.ambiguous.filter(kind => missing[kind]) };
}

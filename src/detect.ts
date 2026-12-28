import { isFlowConfigured, isPowerUnit, type CardConfig, type Consumer, type FlowConfig, type Hass } from './power';

export type SourceKind = 'solar' | 'grid' | 'battery';
export type Field = SourceKind | 'soc' | 'consumers';
type Found = Pick<CardConfig, 'solar_entity' | 'grid' | 'battery' | 'battery_soc_entity' | 'consumers'>;
export interface Suggestion { config: Found; ambiguous: SourceKind[] }

/** Both the current (`energy_sources`) and the newer (`sources`) energy dashboard format. */
interface PowerSensors { stat_rate?: string; stat_rate_inverted?: string; stat_rate_from?: string; stat_rate_to?: string }
interface EnergySource {
  type: string; resource?: string; stat_rate?: string; stat_soc?: string;
  power_config?: PowerSensors; rate_config?: PowerSensors;
  power?: { stat_rate?: string; power_config?: PowerSensors }[];
}
interface EnergyDevice { resource?: string; stat_rate?: string; name?: string; included_in_stat?: string }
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

export function fromEnergyDashboard(hass: Hass, prefs: EnergyPreferences): Suggestion {
  const config: Found = {};
  const flows: Record<SourceKind, FlowConfig[]> = { solar: [], grid: [], battery: [] };
  const charge: string[] = [];
  for (const source of (prefs.sources ?? prefs.energy_sources ?? []).filter(isElectric)) {
    const kind = Object.hasOwn(KINDS, source.type) ? KINDS[source.type] : undefined;
    if (!kind) continue;
    // Older grid entries keep their power sensors in a nested list.
    for (const part of source.power ?? [source]) {
      const flow = flowOf(hass, part);
      if (flow) flows[kind].push(flow);
    }
    if (kind === 'battery' && source.stat_soc && hass.states[source.stat_soc]) charge.push(source.stat_soc);
  }
  if (flows.solar.length === 1) config.solar_entity = flows.solar[0].entity;
  if (flows.grid.length === 1) config.grid = flows.grid[0];
  if (flows.battery.length === 1) config.battery = flows.battery[0];
  if (charge.length === 1 && flows.battery.length < 2) config.battery_soc_entity = charge[0];
  const consumers: Consumer[] = [];
  for (const device of (prefs.devices ?? prefs.device_consumption ?? []).filter(isElectric)) {
    // Devices behind another listed meter would be counted twice.
    if (device.included_in_stat || !isPower(hass, device.stat_rate) || consumers.some(c => c.entity === device.stat_rate)) continue;
    consumers.push(device.name ? { entity: device.stat_rate, name: device.name } : { entity: device.stat_rate });
  }
  if (consumers.length) config.consumers = consumers.slice(0, MAX_CONSUMERS);
  return { config, ambiguous: (Object.keys(flows) as SourceKind[]).filter(kind => flows[kind].length > 1) };
}

const GRID = /(^|[^a-z])(grid|netz)|netz(bezug|einspeis)|smart_?meter/;
const GRID_IMPORT = /import|bezug|consum|from_grid/;
const GRID_EXPORT = /export|einspeis|feed|return|to_grid/;
const SOLAR = /solar|photovolta|(^|[^a-z])pv([^a-z]|$)/;
// "battery" alone would also match phones and other battery powered devices.
const STORAGE = /speicher|powerwall|(home|house|haus|solar|pv|storage|inverter|wechselrichter)[ _]?(battery|batterie|akku)|sensor\.(battery|batterie)_/;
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
  const storage = power.filter(s => STORAGE.test(s.text));
  const grid = power.filter(s => GRID.test(s.text) && !storage.includes(s));
  const config: Found = {
    solar_entity: only(power.filter(s => SOLAR.test(s.text) && !storage.includes(s) && !grid.includes(s))),
    grid: pair(grid, GRID_IMPORT, GRID_EXPORT),
    // Discharging supplies the home. "Discharge" also contains "charge", so test it first.
    battery: storagePair(storage),
    battery_soc_entity: only(sensors.filter(s => STORAGE.test(s.text) && s.state.attributes.device_class === 'battery' && s.state.attributes.unit_of_measurement === '%')),
  };
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined));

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
  if (dashboard.ambiguous.includes('solar')) delete guessed.solar_entity;
  if (dashboard.ambiguous.includes('grid')) delete guessed.grid;
  if (dashboard.ambiguous.includes('battery')) { delete guessed.battery; delete guessed.battery_soc_entity; }
  return { config: { ...guessed, ...dashboard.config }, ambiguous: dashboard.ambiguous };
}

/** Fill only what the user has not configured yet. */
export function mergeSuggestion(config: CardConfig, suggestion: Suggestion): { config: CardConfig; added: Field[]; ambiguous: SourceKind[] } {
  const { solar_entity, grid, battery, battery_soc_entity, consumers } = suggestion.config;
  const next = { ...config };
  const added: Field[] = [];
  if (!config.solar_entity && solar_entity) { next.solar_entity = solar_entity; added.push('solar'); }
  if (!isFlowConfigured(config.grid) && grid) { next.grid = grid; added.push('grid'); }
  if (!isFlowConfigured(config.battery) && battery) { next.battery = battery; added.push('battery'); }
  if (!config.battery_soc_entity && battery_soc_entity) { next.battery_soc_entity = battery_soc_entity; added.push('soc'); }
  if (!config.consumers?.length && consumers?.length) { next.consumers = consumers; added.push('consumers'); }
  const missing = { solar: !config.solar_entity, grid: !isFlowConfigured(config.grid), battery: !isFlowConfigured(config.battery) };
  return { config: next, added, ambiguous: suggestion.ambiguous.filter(kind => missing[kind]) };
}

import { DEFAULT_COLORS, isHexColor, plantColor, pickerColor, type ColorKey } from './colors';
import { LitElement, html, css, nothing } from 'lit';
import type { CardConfig, Consumer, Hass, FlowConfig, SeparateMeter, SolarSource } from './power';
import { DEFAULT_ANIMATION_POWER_MAX } from './motion';
import { POWER_UNITS } from './power';
import { localizer, type Localizer, type TextKey } from './i18n';
import { allEnergyIds, ENERGY_KEYS, energyIds, type EnergyConfig } from './energy';
import { detectSensors, mergeSuggestion, type Field } from './detect';

type DeviceList = 'consumers' | 'solar_sources';
type NumberKey = 'battery_soc_low' | 'battery_soc_high' | 'battery_capacity' | 'battery_reserve' | 'animation_power_max';
const NUMBER_DEFAULTS: Record<NumberKey, number | undefined> = { battery_soc_low:20, battery_soc_high:80, battery_capacity:undefined, battery_reserve:0, animation_power_max:DEFAULT_ANIMATION_POWER_MAX };
type Numbers = Partial<Record<NumberKey, number>>;
const NUMBER_KEYS = Object.keys(NUMBER_DEFAULTS) as NumberKey[];

/** What the card does when a setting is absent; shown in the form but not written. */
const OPTION_DEFAULTS = { layout:'normal', show_header:true, show_sources:true, show_solar:true, show_separate_meter:true, show_energy:true, show_consumers:true, show_top_consumers:true, sort_by_power:false } as const;
const FIELD_LABELS: Record<Field, TextKey> = { solar:'solar', plants:'solar_plants', grid:'grid', battery:'battery', soc:'ed_soc', capacity:'ed_capacity', energy:'ed_energy', consumers:'consumers' };

/** Mirrors the limits in the card's setConfig, which rejects the whole configuration. */
function numberErrors(numbers: Numbers): Partial<Record<NumberKey, TextKey>> {
  const value = (key: NumberKey) => numbers[key] ?? NUMBER_DEFAULTS[key] ?? NaN;
  const low = value('battery_soc_low'), high = value('battery_soc_high');
  const errors: Partial<Record<NumberKey, TextKey>> = {};
  if (!(low >= 0 && high <= 100 && low < high)) errors.battery_soc_low = errors.battery_soc_high = 'ed_error_soc';
  if (!(value('animation_power_max') > 0)) errors.animation_power_max = 'ed_error_animation_max';
  if (value('battery_capacity') <= 0) errors.battery_capacity = 'ed_error_capacity';
  if (!(value('battery_reserve') >= 0 && value('battery_reserve') < 100)) errors.battery_reserve = 'ed_error_reserve';
  return errors;
}

class EnergyFlowEditor extends LitElement {
  static properties = { hass: { attribute:false }, config: { state:true }, numbers: { state:true }, notice: { state:true } };
  declare hass: Hass;
  declare config: CardConfig;
  private notice = '';
  private get l(): Localizer { return localizer(this.hass); }
  /** Number fields as typed; may be incomplete or invalid and then stay unsaved. */
  private numbers: Numbers = {};
  setConfig(config: CardConfig) {
    // Home Assistant echoes our own changes; only outside edits discard typed values.
    if (NUMBER_KEYS.some(key => config[key] !== this.config?.[key])) this.numbers = {};
    this.config = { ...config };
  }
  private updateConfig(patch: Partial<CardConfig>, replace = false) {
    this.config = replace ? patch as CardConfig : { ...this.config, ...patch };
    this.dispatchEvent(new CustomEvent('config-changed', { detail:{ config:this.config }, bubbles:true, composed:true }));
  }
  private form(schema: unknown[], data: Record<string, unknown>, change: (value: any) => void, error: Record<string, string> = {}) {
    return html`<ha-form .hass=${this.hass} .schema=${schema} .data=${data} .error=${error}
      .computeLabel=${(s: {label?:string;name:string}) => s.label || s.name}
      @value-changed=${(e: CustomEvent) => { e.stopPropagation(); change(e.detail.value); }}></ha-form>`;
  }
  private entity(name:string, label:string, soc = false) {
    return { name, label, selector:{ entity:{ domain:'sensor', device_class: soc ? 'battery' : 'power' } } };
  }
  private async detect() {
    const l = this.l;
    this.notice = l.text('ed_detecting');
    const suggestion = await detectSensors(this.hass);
    // Merge into the current configuration: it may have changed while waiting.
    const { config, added, ambiguous } = mergeSuggestion(this.config, suggestion);
    const names = (fields: Field[]) => fields.map(field => l.text(FIELD_LABELS[field])).join(', ');
    this.notice = [
      added.length ? l.text('ed_detect_done', { fields: names(added) }) : ambiguous.length ? '' : l.text('ed_detect_none'),
      ambiguous.length ? l.text('ed_detect_ambiguous', { fields: names(ambiguous) }) : '',
    ].filter(Boolean).join(' ');
    if (!added.length) return;
    // Fields already touched would otherwise hide, and later delete, detected numbers.
    this.numbers = {};
    this.updateConfig(config, true);
  }
  private source(key:'grid'|'battery') {
    const l = this.l;
    const v = this.config[key] ?? {};
    const combined = Object.hasOwn(v, 'entity');
    const battery = key === 'battery';
    return html`<details open><summary>${l.text(key)}</summary>
      <p>${l.text(battery ? 'ed_battery_direction' : 'ed_grid_direction')}</p>
      <label class="check"><input type="checkbox" .checked=${combined} @change=${(e:Event) => {
        const checked = (e.target as HTMLInputElement).checked;
        // Preserve the chosen sensor mode before an entity is selected.
        this.updateConfig({ [key]: checked ? { entity:'' } : {} });
      }}>${l.text('ed_signed')}</label>
      ${this.form(combined ? [this.entity('entity',l.text('ed_signed_sensor')), {name:'invert',label:l.text('ed_invert'),selector:{boolean:{}}}] : [this.entity('import_entity',l.text(battery ? 'ed_discharge' : 'ed_import')),this.entity('export_entity',l.text(battery ? 'ed_charge' : 'ed_export'))], v as Record<string,unknown>, (data: FlowConfig) => this.updateConfig({[key]:data}))}
    </details>`;
  }
  private separateMeter() {
    const l = this.l;
    const meter = this.config.separate_meter ?? {};
    const save = (value: SeparateMeter) => {
      const filled = Object.fromEntries(Object.entries(value).filter(([, v]) => v)) as SeparateMeter;
      const { separate_meter:_, ...rest } = this.config;
      this.updateConfig(Object.keys(filled).length ? { ...rest, separate_meter:filled } : rest, true);
    };
    const schema = [
      this.entity('entity',l.text('ed_consumer_sensor')), { name:'name', label:l.text('ed_consumer_name'), selector:{ text:{} } },
      { name:'icon', label:l.text('ed_consumer_icon'), selector:{ icon:{} } },
      { name:'energy', label:l.text('ed_plant_energy'), selector:{ entity:{ domain:'sensor', device_class:'energy' } } },
    ];
    return html`<details ?open=${Boolean(meter.entity)}><summary>${l.text('separate_meter')}</summary><p>${l.text('ed_separate_hint')}</p>
      ${this.form(schema, meter as Record<string, unknown>, (value: SeparateMeter) => save({ ...meter, ...value }))}
      ${this.colorControl('separate',l.text('ed_consumer_color'),meter.color,this.config.colors?.grid || DEFAULT_COLORS.grid,hex => save({ ...this.config.separate_meter, color:hex }))}
    </details>`;
  }
  private energy() {
    const l = this.l;
    const schema = ENERGY_KEYS.map(key => ({ name:key, label:l.text(`ed_energy_${key}`), selector:{ entity:{ multiple:true, filter:{ domain:'sensor', device_class:'energy' } } } }));
    const data = Object.fromEntries(ENERGY_KEYS.map(key => [key, energyIds(this.config.energy, key)]));
    return html`<details ?open=${allEnergyIds(this.config.energy).length > 0}><summary>${l.text('ed_energy')}</summary><p>${l.text('ed_energy_hint')}</p>
      ${this.form(schema, data, (value: EnergyConfig) => {
        const energy: EnergyConfig = {};
        for (const key of ENERGY_KEYS) {
          const ids = energyIds(value, key);
          if (ids.length) energy[key] = ids.length === 1 ? ids[0] : ids;
        }
        const { energy:_, ...rest } = this.config;
        this.updateConfig(Object.keys(energy).length ? { ...rest, energy } as CardConfig : rest, true);
      })}</details>`;
  }
  private devices(key:DeviceList): (Consumer & SolarSource)[] { return [...(this.config[key] ?? [])]; }
  private editDevice(key:DeviceList, index:number, patch:Partial<Consumer & SolarSource>) {
    // The card rejects devices without a sensor; wait until another one is chosen.
    if ('entity' in patch && !patch.entity) return;
    const devices = this.devices(key);
    devices[index] = { ...devices[index], ...patch };
    // The card rejects peak power that is not positive, for example while typing "0.8".
    if (key === 'solar_sources' && !(Number(devices[index].peak) > 0)) delete devices[index].peak;
    this.updateConfig({ [key]:devices });
  }
  /** Consumers and solar plants: the same list with different fields. */
  private deviceList(key:DeviceList, id:string, schema:unknown[], fallback:(index:number) => string, addLabel:string) {
    const l = this.l;
    const devices = this.devices(key);
    return html`${devices.map((device,index) => html`<div class="consumer">
        ${this.form(schema, device as unknown as Record<string,unknown>, data => this.editDevice(key,index,data))}
        ${this.colorControl(`${id}-${index}`,l.text('ed_consumer_color'),device.color,fallback(index),hex=>{
          const next=this.devices(key);
          const {color:_,...rest}=next[index];
          next[index]=hex ? {...rest,color:hex} : rest;
          this.updateConfig({ [key]:next });
        })}
        <div class="actions"><button ?disabled=${index === 0} @click=${() => {
          const next = this.devices(key);
          [next[index-1],next[index]] = [next[index],next[index-1]];
          this.updateConfig({ [key]:next });
        }}>${l.text('ed_move_up')}</button><button @click=${() => this.updateConfig({ [key]:this.devices(key).filter((_,i) => i !== index) })}>${l.text('ed_remove')}</button></div>
      </div>`)}
      <ha-entity-picker .hass=${this.hass} .includeDomains=${['sensor']} .includeUnitOfMeasurement=${POWER_UNITS} label=${addLabel} .value=${''}
        @value-changed=${(e:CustomEvent) => {
          e.stopPropagation();
          if (e.detail.value && !devices.some(d => d.entity === e.detail.value)) this.updateConfig({ [key]:[...this.devices(key),{entity:e.detail.value}] });
        }}></ha-entity-picker>`;
  }
  private plants() {
    const l = this.l;
    const schema = [
      this.entity('entity',l.text('ed_consumer_sensor')), { name:'name', label:l.text('ed_consumer_name'), selector:{ text:{} } },
      { name:'energy', label:l.text('ed_plant_energy'), selector:{ entity:{ domain:'sensor', device_class:'energy' } } },
      { name:'peak', label:l.text('ed_plant_peak'), selector:{ number:{ mode:'box', min:0, max:10000, step:'any', unit_of_measurement:'kWp' } } },
    ];
    const solar = this.config.colors?.solar || DEFAULT_COLORS.solar;
    return html`<details ?open=${this.devices('solar_sources').length > 0}><summary>${l.text('solar_plants')}</summary><p>${l.text('ed_plants_hint')}</p>
      <div class="editor">${this.deviceList('solar_sources','plant',schema,index => { const color = plantColor(index); return isHexColor(color) ? color : solar; },l.text('ed_add_plant'))}</div></details>`;
  }
  private sourceColor(key:ColorKey,label:string) {
    return this.colorControl(key,label,this.config.colors?.[key],DEFAULT_COLORS[key],hex=>{
      const colors={...this.config.colors};
      if(hex) colors[key]=hex;else delete colors[key];
      this.updateConfig({colors});
    });
  }
  /** Only complete hex codes are saved; the card rejects anything else. */
  private colorControl(id:string,label:string,current:string|undefined,fallback:string,change:(hex:string)=>void) {
    const value=isHexColor(current) ? current : fallback;
    const save=(input:HTMLInputElement)=>{
      const hex=input.value.trim();
      if(hex && !isHexColor(hex)) {input.setCustomValidity(this.l.text('ed_color_invalid'));input.reportValidity();return;}
      input.setCustomValidity('');
      change(hex);
    };
    return html`<div class="color-row"><label for=${`hex-${id}`}>${label}</label>
      <input type="color" aria-label=${this.l.text('ed_color_picker', { name: label })} .value=${pickerColor(value)} @input=${(e:Event)=>save(e.target as HTMLInputElement)}>
      <input id=${`hex-${id}`} aria-label=${this.l.text('ed_color_hex', { name: label })} type="text" placeholder=${fallback} .value=${current || ''}
        @input=${(e:Event)=>(e.target as HTMLInputElement).setCustomValidity('')} @change=${(e:Event)=>save(e.target as HTMLInputElement)}></div>`;
  }
  /** Typed values take precedence over saved ones, which take precedence over defaults. */
  private shownNumbers(): Numbers {
    const numbers: Numbers = { ...NUMBER_DEFAULTS };
    for (const key of NUMBER_KEYS) if (this.config[key] !== undefined) numbers[key] = this.config[key];
    return { ...numbers, ...this.numbers };
  }
  private updateGeneral(data: Record<string, unknown>) {
    const { animation_mode, ...values } = data;
    const next = { ...this.config, ...values } as CardConfig;
    if (animation_mode === 'auto') delete next.animation;
    else next.animation = animation_mode === 'on';
    const typed: Numbers = { ...this.numbers };
    for (const key of NUMBER_KEYS) if (key in data) typed[key] = data[key] as number | undefined;
    this.numbers = typed;
    const errors = numberErrors(this.shownNumbers());
    for (const key of NUMBER_KEYS) {
      const saved = this.config[key];
      const value = errors[key] ? saved : key in typed ? typed[key] : saved;
      // The form shows defaults; do not write them unless they were set explicitly.
      if (value === undefined || (saved === undefined && value === NUMBER_DEFAULTS[key])) delete next[key];
      else next[key] = value;
    }
    for (const [key, value] of Object.entries(OPTION_DEFAULTS)) {
      if (next[key as keyof CardConfig] === value && this.config[key as keyof CardConfig] === undefined) delete next[key as keyof CardConfig];
    }
    this.updateConfig(next, true);
  }
  render() {
    if (!this.hass || !this.config) return nothing;
    const l = this.l;
    const numbers = this.shownNumbers();
    const errors = Object.fromEntries(Object.entries(numberErrors(numbers)).map(([key, text]) => [key, l.text(text)]));
    const toggle = (name: string, label: TextKey) => ({ name, label:l.text(label), selector:{ boolean:{} } });
    const number = (name: NumberKey, label: TextKey, limits: Record<string, unknown>) => ({ name, label:l.text(label), selector:{ number:{ mode:'box', ...limits } } });
    const select = (name: string, label: TextKey, options: [string, TextKey][]) => ({ name, label:l.text(label), selector:{ select:{ options:options.map(([value, text]) => ({ value, label:l.text(text) })) } } });
    const schema = [
      { name:'title', label:l.text('ed_title'), selector:{ text:{} } },
      this.entity('solar_entity', l.text('ed_solar')),
      this.entity('battery_soc_entity', l.text('ed_soc'), true),
      number('battery_soc_low', 'ed_soc_low', { min:0, max:99, step:1 }),
      number('battery_soc_high', 'ed_soc_high', { min:1, max:100, step:1 }),
      number('battery_capacity', 'ed_capacity', { min:0.1, max:1000, step:'any', unit_of_measurement:'kWh' }),
      number('battery_reserve', 'ed_reserve', { min:0, max:99, step:1 }),
      select('layout', 'ed_layout', [['normal', 'ed_layout_normal'], ['compact', 'ed_layout_compact']]),
      toggle('show_header', 'ed_show_header'), toggle('show_sources', 'ed_show_sources'), toggle('show_solar', 'ed_show_solar'), toggle('show_separate_meter', 'ed_show_separate'), toggle('show_energy', 'ed_show_energy'), toggle('show_consumers', 'ed_show_consumers'), toggle('show_top_consumers', 'ed_show_top_consumers'),
      select('animation_mode', 'ed_animation', [['auto', 'ed_animation_auto'], ['on', 'ed_animation_on'], ['off', 'ed_animation_off']]),
      number('animation_power_max', 'ed_animation_max', { min:100, max:1000000, step:100, unit_of_measurement:'W' }),
      toggle('sort_by_power', 'ed_sort'),
    ];
    const data = { ...OPTION_DEFAULTS, ...this.config, ...numbers, animation_mode:this.config.animation === true ? 'on' : this.config.animation === false ? 'off' : 'auto' };
    const colors: [ColorKey, TextKey][] = [['solar', 'solar'], ['grid', 'grid'], ['battery', 'battery'], ['home', 'home'], ['consumers', 'consumers'], ['charging', 'charging'], ['discharging', 'discharging'], ['battery_low', 'ed_battery_low'], ['battery_medium', 'ed_battery_medium'], ['battery_high', 'ed_battery_high']];
    return html`<div class="editor">
      <div class="detect"><button type="button" @click=${() => this.detect()}>${l.text('ed_detect')}</button><p>${l.text('ed_detect_hint')}</p>
        <p class="notice" role="status">${this.notice}</p></div>
      ${this.form(schema, data, value => this.updateGeneral(value), errors)}
      <p>${l.text('ed_capacity_hint')}</p>
      <p>${l.text('ed_soc_hint')}</p>
      <p>${l.text('ed_animation_hint')}</p>
      <details><summary>${l.text('ed_colors')}</summary><p>${l.text('ed_colors_hint')}</p>
        ${colors.map(([key, label]) => this.sourceColor(key, l.text(label)))}
      </details>
      ${this.plants()}${this.source('grid')}${this.source('battery')}${this.separateMeter()}${this.energy()}
      <h3>${l.text('consumers')}</h3><p>${l.text('ed_consumers_hint')}</p>
      ${this.deviceList('consumers','consumer',[this.entity('entity',l.text('ed_consumer_sensor')),{name:'name',label:l.text('ed_consumer_name'),selector:{text:{}}},{name:'icon',label:l.text('ed_consumer_icon'),selector:{icon:{}}}],() => this.config.colors?.consumers || DEFAULT_COLORS.consumers,l.text('ed_add_consumer'))}
      <p>${l.text('ed_units_hint')}</p>
    </div>`;
  }
  static styles = css`
    .color-row { display:grid;grid-template-columns:1fr 40px 110px;gap:8px;align-items:center;margin:10px 0; }.color-row input[type=text] { width:100%;box-sizing:border-box;padding:8px;border:1px solid var(--divider-color,#555);border-radius:6px;background:var(--card-background-color);color:var(--primary-text-color);font:inherit; }.color-row input[type=color] { width:36px;height:36px;padding:2px;cursor:pointer; }
    .editor { display:grid;gap:16px; } details { border:1px solid var(--divider-color,#555);border-radius:12px;padding:16px; } summary { cursor:pointer;font-weight:600; } p { font-size:12px;color:var(--secondary-text-color);line-height:1.6; } .check { display:flex;align-items:center;gap:8px;margin:14px 0; } .consumer { padding:16px;border:1px solid var(--divider-color,#555);border-radius:12px; }.detect p { margin:8px 0 0; }.notice { color:var(--primary-text-color); }.notice:empty { display:none; }.actions { display:flex;gap:8px;margin-top:10px; } button { font:inherit;color:var(--primary-color);background:transparent;border:1px solid var(--divider-color,#555);border-radius:6px;padding:8px 12px;cursor:pointer; } button:disabled { opacity:.4; } h3 { margin:0; }
  `;
}
if (!customElements.get('energy-flow-card-editor')) customElements.define('energy-flow-card-editor',EnergyFlowEditor);

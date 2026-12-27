import { DEFAULT_COLORS, isHexColor, pickerColor, type ColorKey } from './colors';
import { LitElement, html, css, nothing } from 'lit';
import type { CardConfig, Consumer, Hass, FlowConfig } from './power';
import { DEFAULT_ANIMATION_POWER_MAX } from './motion';

const NUMBER_DEFAULTS = { battery_soc_low:20, battery_soc_high:80, animation_power_max:DEFAULT_ANIMATION_POWER_MAX };
type NumberKey = keyof typeof NUMBER_DEFAULTS;
type Numbers = Partial<Record<NumberKey, number>>;
const NUMBER_KEYS = Object.keys(NUMBER_DEFAULTS) as NumberKey[];

/** Mirrors the limits in the card's setConfig, which rejects the whole configuration. */
function numberErrors(numbers: Numbers): Partial<Record<NumberKey, string>> {
  const { battery_soc_low:low, battery_soc_high:high, animation_power_max:max } = { ...NUMBER_DEFAULTS, ...definedOnly(numbers) };
  const errors: Partial<Record<NumberKey, string>> = {};
  if (!(low >= 0 && high <= 100 && low < high)) errors.battery_soc_low = errors.battery_soc_high = 'Low must be smaller than high, both between 0 and 100. Not saved yet.';
  if (!(max > 0)) errors.animation_power_max = 'Enter a value above 0 W. Not saved yet.';
  return errors;
}
const definedOnly = (numbers: Numbers): Numbers => Object.fromEntries(Object.entries(numbers).filter(([, value]) => value !== undefined));

class EnergyFlowEditor extends LitElement {
  static properties = { hass: { attribute:false }, config: { state:true }, numbers: { state:true } };
  declare hass: Hass;
  declare config: CardConfig;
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
  private source(key:'grid'|'battery') {
    const v = this.config[key] ?? {};
    const combined = Object.hasOwn(v, 'entity');
    const battery = key === 'battery';
    return html`<details open><summary>${battery ? 'Battery' : 'Grid'}</summary>
      <p>${battery ? 'Discharge supplies the home; charge draws power from it.' : 'Import supplies the home; export sends power to the grid.'}</p>
      <label class="check"><input type="checkbox" .checked=${combined} @change=${(e:Event) => {
        const checked = (e.target as HTMLInputElement).checked;
        // Preserve the chosen sensor mode before an entity is selected.
        this.updateConfig({ [key]: checked ? { entity:'' } : {} });
      }}>One signed sensor</label>
      ${this.form(combined ? [this.entity('entity','Signed power sensor'), {name:'invert',label:'Invert direction (default: positive = import / discharge)',selector:{boolean:{}}}] : [this.entity('import_entity',battery ? 'Discharge power' : 'Grid import'),this.entity('export_entity',battery ? 'Charge power' : 'Grid export')], v as Record<string,unknown>, (data: FlowConfig) => this.updateConfig({[key]:data}))}
    </details>`;
  }
  private editConsumer(index:number, patch:Partial<Consumer>) {
    const consumers = [...(this.config.consumers ?? [])];
    consumers[index] = { ...consumers[index], ...patch };
    this.updateConfig({consumers});
  }
  private sourceColor(key:ColorKey,label:string) {
    return this.colorControl(key,label,this.config.colors?.[key],DEFAULT_COLORS[key],hex=>{
      const colors={...this.config.colors};
      if(hex) colors[key]=hex;else delete colors[key];
      this.updateConfig({colors});
    });
  }
  private consumerColor(index:number,device:Consumer) {
    return this.colorControl(`consumer-${index}`,'Color (optional)',device.color,this.config.colors?.consumers || DEFAULT_COLORS.consumers,hex=>{
      const consumers=[...(this.config.consumers ?? [])];
      const {color:_,...rest}=consumers[index];
      consumers[index]=hex ? {...rest,color:hex} : rest;
      this.updateConfig({consumers});
    });
  }
  /** Only complete hex codes are saved; the card rejects anything else. */
  private colorControl(id:string,label:string,current:string|undefined,fallback:string,change:(hex:string)=>void) {
    const value=isHexColor(current) ? current : fallback;
    const save=(input:HTMLInputElement)=>{
      const hex=input.value.trim();
      if(hex && !isHexColor(hex)) {input.setCustomValidity('Use #RGB or #RRGGBB');input.reportValidity();return;}
      input.setCustomValidity('');
      change(hex);
    };
    return html`<div class="color-row"><label for=${`hex-${id}`}>${label}</label>
      <input type="color" aria-label=${`${label} picker`} .value=${pickerColor(value)} @input=${(e:Event)=>save(e.target as HTMLInputElement)}>
      <input id=${`hex-${id}`} aria-label=${`${label} hex`} type="text" placeholder=${fallback} .value=${current || ''}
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
    this.updateConfig(next, true);
  }
  render() {
    if (!this.hass || !this.config) return nothing;
    const numbers = this.shownNumbers();
    return html`<div class="editor">
      ${this.form([{name:'title',label:'Title',selector:{text:{}}},this.entity('solar_entity','Solar production'),this.entity('battery_soc_entity','Battery state of charge',true),{name:'battery_soc_low',label:'Low battery below (%)',selector:{number:{min:0,max:99,step:1,mode:'box'}}},{name:'battery_soc_high',label:'High battery from (%)',selector:{number:{min:1,max:100,step:1,mode:'box'}}},{name:'animation_mode',label:'Flow animation',selector:{select:{options:[{value:'auto',label:'Follow device preference'},{value:'on',label:'Always animate'},{value:'off',label:'Off'}]}}},{name:'animation_power_max',label:'Full animation at (W)',selector:{number:{min:100,max:1000000,step:100,mode:'box',unit_of_measurement:'W'}}},{name:'sort_by_power',label:'Sort consumers by current power',selector:{boolean:{}}}],{...this.config,...numbers,animation_mode:this.config.animation === true ? 'on' : this.config.animation === false ? 'off' : 'auto'},data => this.updateGeneral(data), numberErrors(numbers))}
      <p>Battery icon colors follow state of charge: red below the low threshold, amber in between, green from the high threshold. Charging/discharging glow is independent.</p>
      <p>Follow device preference respects reduced motion. Always animate enables moving flow dots even when reduced motion is enabled on this device. Idle flows fade to a stop. Full animation at sets the power where speed, particle density, and brightness reach their limits (default: 10,000 W). Higher readings still display normally.</p>
      <details><summary>Colors</summary><p>Enter #RGB or #RRGGBB. Clear a hex field to restore its default.</p>
        ${this.sourceColor('solar','Solar')}${this.sourceColor('grid','Grid')}${this.sourceColor('battery','Battery')}${this.sourceColor('home','Home')}${this.sourceColor('consumers','Consumers')}${this.sourceColor('charging','Charging')}${this.sourceColor('discharging','Discharging')}${this.sourceColor('battery_low','Battery low')}${this.sourceColor('battery_medium','Battery medium')}${this.sourceColor('battery_high','Battery high')}
      </details>
      ${this.source('grid')}${this.source('battery')}
      <h3>Consumers</h3><p>Choose individual, non-overlapping power sensors. Home consumption is calculated automatically.</p>
      ${(this.config.consumers ?? []).map((device,index) => html`<div class="consumer">
        ${this.form([this.entity('entity','Power sensor'),{name:'name',label:'Display name',selector:{text:{}}},{name:'icon',label:'Icon',selector:{icon:{}}}], device as unknown as Record<string,unknown>, data => this.editConsumer(index,data))}
        ${this.consumerColor(index,device)}
        <div class="actions"><button ?disabled=${index === 0} @click=${() => {
          const consumers = [...(this.config.consumers ?? [])];
          [consumers[index-1],consumers[index]] = [consumers[index],consumers[index-1]];
          this.updateConfig({consumers});
        }}>Move up</button><button @click=${() => this.updateConfig({consumers:this.config.consumers?.filter((_,i) => i !== index)})}>Remove</button></div>
      </div>`)}
      <ha-entity-picker .hass=${this.hass} .includeDomains=${['sensor']} .includeUnitOfMeasurement=${['W','kW']} label="Add a consumer" .value=${''}
        @value-changed=${(e:CustomEvent) => {
          e.stopPropagation();
          if (e.detail.value && !(this.config.consumers ?? []).some(c => c.entity === e.detail.value)) this.updateConfig({consumers:[...(this.config.consumers ?? []),{entity:e.detail.value}]});
        }}></ha-entity-picker>
      <p>Power sensors must report W or kW. A combined sensor uses positive values for grid import or battery discharge; use invert direction if necessary. Unconfigured sources count as zero.</p>
    </div>`;
  }
  static styles = css`
    .color-row { display:grid;grid-template-columns:1fr 40px 110px;gap:8px;align-items:center;margin:10px 0; }.color-row input[type=text] { width:100%;box-sizing:border-box;padding:8px;border:1px solid var(--divider-color,#555);border-radius:6px;background:var(--card-background-color);color:var(--primary-text-color);font:inherit; }.color-row input[type=color] { width:36px;height:36px;padding:2px;cursor:pointer; }
    .editor { display:grid;gap:16px; } details { border:1px solid var(--divider-color,#555);border-radius:12px;padding:16px; } summary { cursor:pointer;font-weight:600; } p { font-size:12px;color:var(--secondary-text-color);line-height:1.6; } .check { display:flex;align-items:center;gap:8px;margin:14px 0; } .consumer { padding:16px;border:1px solid var(--divider-color,#555);border-radius:12px; }.actions { display:flex;gap:8px;margin-top:10px; } button { font:inherit;color:var(--primary-color);background:transparent;border:1px solid var(--divider-color,#555);border-radius:6px;padding:8px 12px;cursor:pointer; } button:disabled { opacity:.4; } h3 { margin:0; }
  `;
}
if (!customElements.get('energy-flow-card-editor')) customElements.define('energy-flow-card-editor',EnergyFlowEditor);

// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LitElement } from 'lit';
import './energy-flow-card';
import type { CardConfig, Hass } from './power';
type Card = LitElement & {setConfig(config:CardConfig):void;hass:Hass};
const hass: Hass = {states:{solar:{state:'2500',attributes:{unit_of_measurement:'W'}},device:{state:'500',attributes:{unit_of_measurement:'W',friendly_name:'Heat pump'}}}};
afterEach(()=>{document.body.replaceChildren();vi.useRealTimers();});
/** Stand-in for ha-form, which always reports its complete data with the edit applied. */
async function generalForm(config:CardConfig) {
  const editor=document.createElement('energy-flow-card-editor') as Card;
  const history:CardConfig[]=[];
  editor.addEventListener('config-changed',(e:Event)=>{history.push((e as CustomEvent).detail.config);editor.setConfig(history.at(-1)!);});
  editor.setConfig(config);editor.hass=hass;document.body.append(editor);await editor.updateComplete;
  const el=editor.shadowRoot!.querySelector('ha-form') as unknown as HTMLElement & {data:Record<string,unknown>;error:Record<string,string>};
  const change=(patch:Record<string,unknown>)=>{el.data={...el.data,...patch};el.dispatchEvent(new CustomEvent('value-changed',{detail:{value:el.data}}));};
  return {editor,form:{el,change},history,saved:()=>history.at(-1)};
}
describe('card and editor integration',()=>{
  it('renders calculated home power and consumer labels',async()=>{
    const card = document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',consumers:[{entity:'device'}]});
    card.hass=hass;
    document.body.append(card);
    await card.updateComplete;
    expect(card.shadowRoot!.textContent).toContain('2.50 kW');
    expect(card.shadowRoot!.textContent).toContain('Heat pump');
    expect(card.shadowRoot!.textContent).toContain('2.00 kW');
  });
  it('updates when Home Assistant sends a new state object',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar'});
    card.hass=hass;
    document.body.append(card);
    await card.updateComplete;
    card.hass={states:{solar:{state:'800',attributes:{unit_of_measurement:'W'}}}};
    await card.updateComplete;
    expect(card.shadowRoot!.textContent).toContain('800 W');
    expect(card.shadowRoot!.textContent).not.toContain('2.50 kW');
  });
  it('shows an unavailable consumer as zero and recalculates the remainder when it recovers',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',consumers:[{entity:'device',name:'Pool'},{entity:'washer',name:'Washing machine'}]});
    const states={solar:{state:'372',attributes:{unit_of_measurement:'W'}},washer:{state:'1',attributes:{unit_of_measurement:'W'}}};
    card.hass={states:{...states,device:{state:'unavailable',attributes:{unit_of_measurement:'W'}}}};
    document.body.append(card);await card.updateComplete;
    const rows=()=>Array.from(card.shadowRoot!.querySelectorAll('.consumer')).map(el=>el.textContent);
    expect(rows()[0]).toContain('0 W');
    expect(rows()[0]).toContain('0%');
    expect(rows()[0]).toContain('Offline');
    expect(rows()[2]).toContain('371 W');
    expect(card.shadowRoot!.querySelector('[role="status"]')).toBeNull();
    card.hass={states:{...states,device:{state:'100',attributes:{unit_of_measurement:'W'}}}};
    await card.updateComplete;
    expect(rows()[0]).toContain('100 W');
    expect(rows()[0]).not.toContain('Offline');
    expect(rows()[2]).toContain('271 W');
  });
  it('holds transient imbalances and expires the hold even without new sensor updates',async()=>{
    vi.useFakeTimers();
    const card=document.createElement('energy-flow-card') as Card;
    const config:CardConfig={type:'custom:energy-flow-card',animation:false,solar_entity:'solar',grid:{entity:'grid'},consumers:[{entity:'device'}]};
    const states=(solar:string)=>({states:{solar:{state:solar,attributes:{unit_of_measurement:'W'}},grid:{state:'-5590',attributes:{unit_of_measurement:'W'}},device:{state:'1',attributes:{unit_of_measurement:'W'}}}});
    card.setConfig(config);card.hass=states('5962');document.body.append(card);await card.updateComplete;
    card.hass=states('5400');await card.updateComplete;
    expect(card.shadowRoot!.querySelector('.home-node .value')!.textContent).toBe('372 W');
    expect(card.shadowRoot!.querySelector('.home-node .sub')!.textContent).toBe('Updating');
    expect(card.shadowRoot!.querySelector('.warning')).toBeNull();
    expect(card.shadowRoot!.querySelectorAll('.consumer')[1].textContent).toContain('371 W');
    await vi.advanceTimersByTimeAsync(2000);
    card.hass=states('5390');await card.updateComplete;
    await vi.advanceTimersByTimeAsync(999);await card.updateComplete;
    expect(card.shadowRoot!.querySelector('.live')!.textContent).toContain('Updating');
    await vi.advanceTimersByTimeAsync(1);await card.updateComplete;
    expect(card.shadowRoot!.querySelector('.live')!.textContent).not.toContain('Updating');
    expect(card.shadowRoot!.querySelector('.warning')!.textContent).toContain('Measurements do not balance');
    card.hass=states('5900');await card.updateComplete;
    expect(card.shadowRoot!.querySelector('.home-node .value')!.textContent).toBe('310 W');
    expect(card.shadowRoot!.querySelector('.warning')).toBeNull();
  });
  it('clears grace timers on recovery, config changes, and disconnect',async()=>{
    vi.useFakeTimers();
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',animation:false,grid:{entity:'grid'}});
    const state=(n:number)=>({states:{grid:{state:String(n),attributes:{unit_of_measurement:'W'}}}});
    card.hass=state(100);document.body.append(card);await card.updateComplete;
    card.hass=state(-100);await card.updateComplete;
    card.hass=state(50);await card.updateComplete;
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(4000);await card.updateComplete;
    expect(card.shadowRoot!.querySelector('.warning')).toBeNull();
    card.hass=state(-100);await card.updateComplete;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'missing'});await card.updateComplete;
    expect(vi.getTimerCount()).toBe(0);
    expect(card.shadowRoot!.querySelector('.home-node .value')!.textContent).toBe('Unavailable');
    card.setConfig({type:'custom:energy-flow-card',animation:false,grid:{entity:'grid'}});await card.updateComplete;
    card.remove();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('inherits entity icons, allows overrides, and labels small consumers accurately',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',consumers:[{entity:'device'},{entity:'tiny',icon:'mdi:car-electric'}]});
    card.hass={states:{...hass.states,tiny:{state:'1',attributes:{unit_of_measurement:'W'}}}};
    document.body.append(card);await card.updateComplete;
    const rows=card.shadowRoot!.querySelectorAll('.consumer');
    expect((rows[0].querySelector('ha-state-icon') as unknown as {stateObj:unknown}).stateObj).toBe(hass.states.device);
    expect((rows[1].querySelector('ha-icon') as unknown as {icon:string}).icon).toBe('mdi:car-electric');
    expect(rows[1].textContent).toContain('<1%');
  });
  it('opens entity details on consumer and solar taps without actions on calculated values',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',consumers:[{entity:'device'}]});
    card.hass=hass;document.body.append(card);await card.updateComplete;
    const entities:string[]=[];
    const events:Event[]=[];
    card.addEventListener('hass-more-info',(e:Event)=>{entities.push((e as CustomEvent).detail.entityId);events.push(e);});
    (card.shadowRoot!.querySelector('button.consumer') as HTMLElement).click();
    card.shadowRoot!.querySelector('[aria-label^="Solar:"]')!.dispatchEvent(new MouseEvent('click'));
    const home=card.shadowRoot!.querySelector('.home-node')!;
    expect(home.getAttribute('role')).toBeNull();
    home.dispatchEvent(new MouseEvent('click'));
    Array.from(card.shadowRoot!.querySelectorAll('.consumer')).at(-1)!.dispatchEvent(new MouseEvent('click'));
    expect(entities).toEqual(['device','solar']);
    expect(events.every(e=>e.bubbles && e.composed)).toBe(true);
  });
  it('opens the active separate source sensor and updates battery charging state',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',grid:{import_entity:'import',export_entity:'export'},battery:{import_entity:'discharge',export_entity:'charge'},battery_soc_entity:'soc'});
    const states=Object.fromEntries(Object.entries({solar:2000,import:0,export:100,discharge:0,charge:200,soc:62}).map(([id,n])=>[id,{state:String(n),attributes:{unit_of_measurement:id==='soc'?'%':'W'}}]));
    card.hass={states};document.body.append(card);await card.updateComplete;
    const entities:string[]=[];
    card.addEventListener('hass-more-info',(e:Event)=>entities.push((e as CustomEvent).detail.entityId));
    card.shadowRoot!.querySelector('[aria-label^="Grid:"]')!.dispatchEvent(new MouseEvent('click'));
    let battery=card.shadowRoot!.querySelector('[aria-label^="Battery:"]')!;
    expect(battery.classList.contains('battery-charging')).toBe(true);
    expect(battery.querySelector('.node-icon')!.getAttribute('data-icon')).toBe('mdi:battery-charging-60');
    expect(battery.querySelector('.node-icon path')!.getAttribute('d')!.length).toBeGreaterThan(100);
    expect(card.shadowRoot!.querySelector('foreignObject')).toBeNull();
    battery.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
    expect(entities).toEqual(['export','charge']);
    card.hass={states:{...states,discharge:{state:'500',attributes:{unit_of_measurement:'W'}},charge:{state:'0',attributes:{unit_of_measurement:'W'}}}};
    await card.updateComplete;
    battery=card.shadowRoot!.querySelector('[aria-label^="Battery:"]')!;
    expect(battery.classList.contains('battery-discharging')).toBe(true);
    battery.dispatchEvent(new KeyboardEvent('keydown',{key:' '}));
    expect(entities.at(-1)).toBe('discharge');
  });
  it('represents the household source shares around the home total',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',grid:{entity:'grid'},battery:{entity:'battery'}});
    card.hass={states:Object.fromEntries(Object.entries({solar:2000,grid:1000,battery:1000}).map(([id,n])=>[id,{state:String(n),attributes:{unit_of_measurement:'W'}}]))};
    document.body.append(card);await card.updateComplete;
    const segments=card.shadowRoot!.querySelectorAll('.home-ring-segment');
    expect(Array.from(segments).map(s=>s.getAttribute('stroke-dasharray'))).toEqual(['50 50','25 75','25 75']);
    expect(card.shadowRoot!.querySelector('.home-node')!.textContent).toContain('4.00 kW');
  });
  it('keeps configured labels as text rather than markup',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',title:'<img src=x>',solar_entity:'solar'});
    card.hass=hass;document.body.append(card);await card.updateComplete;
    expect(card.shadowRoot!.querySelector('img')).toBeNull();
    expect(card.shadowRoot!.textContent).toContain('<img src=x>');
  });
  it('emits editor changes and permits choosing combined mode before selecting a sensor',async()=>{
    const editor=document.createElement('energy-flow-card-editor') as Card;
    editor.setConfig({type:'custom:energy-flow-card'});editor.hass=hass;document.body.append(editor);
    await editor.updateComplete;
    let changed: CardConfig | undefined;
    editor.addEventListener('config-changed',(e:Event)=>{changed=(e as CustomEvent).detail.config;});
    const checkbox=editor.shadowRoot!.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    checkbox.checked=true;checkbox.dispatchEvent(new Event('change'));
    await editor.updateComplete;
    expect(changed?.grid).toEqual({entity:''});
    const forms=editor.shadowRoot!.querySelectorAll('details ha-form');
    const schema=(forms[0] as unknown as {schema:{name:string}[]}).schema;
    expect(schema[0].name).toBe('entity');
    forms[0].dispatchEvent(new CustomEvent('value-changed',{detail:{value:{entity:'sensor.grid',invert:true}}}));
    expect(changed?.grid).toEqual({entity:'sensor.grid',invert:true});
  });
  it('saves hex colors, restores defaults, and preserves unrelated settings',async()=>{
    const editor=document.createElement('energy-flow-card-editor') as Card;
    editor.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',colors:{grid:'#123456'}});editor.hass=hass;
    document.body.append(editor);await editor.updateComplete;
    let config:CardConfig|undefined;
    editor.addEventListener('config-changed',(e:Event)=>config=(e as CustomEvent).detail.config);
    const input=editor.shadowRoot!.querySelector('#hex-solar') as HTMLInputElement;
    input.value='#abc';input.dispatchEvent(new Event('change'));
    expect(config).toMatchObject({solar_entity:'solar',colors:{solar:'#abc',grid:'#123456'}});
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig(config!);expect(card.style.getPropertyValue('--ef-solar')).toBe('#abc');
    expect(()=>card.setConfig({...config!,colors:{solar:'red'}})).toThrow('hex');
    input.value='';input.dispatchEvent(new Event('change'));
    card.setConfig(config!);expect(card.style.getPropertyValue('--ef-solar')).toBe('');
    expect(card.style.getPropertyValue('--ef-grid')).toBe('#123456');
  });
  it('edits battery thresholds and rejects inconsistent ranges',async()=>{
    const editor=document.createElement('energy-flow-card-editor') as Card;
    editor.setConfig({type:'custom:energy-flow-card'});editor.hass=hass;document.body.append(editor);await editor.updateComplete;
    const form=editor.shadowRoot!.querySelector('ha-form')!;
    expect((form as unknown as {data:CardConfig}).data).toMatchObject({battery_soc_low:20,battery_soc_high:80});
    let config:CardConfig|undefined;
    editor.addEventListener('config-changed',(e:Event)=>config=(e as CustomEvent).detail.config);
    form.dispatchEvent(new CustomEvent('value-changed',{detail:{value:{animation_mode:'auto',battery_soc_low:25,battery_soc_high:85}}}));
    expect(config).toMatchObject({battery_soc_low:25,battery_soc_high:85});
    const card=document.createElement('energy-flow-card') as Card;
    for(const [low,high] of [[-1,80],[20,101],[80,20],[20,20],[NaN,80]]) {
      expect(()=>card.setConfig({type:'custom:energy-flow-card',battery_soc_low:low,battery_soc_high:high})).toThrow('thresholds');
    }
    expect(()=>card.setConfig(config!)).not.toThrow();
  });
  it('stores the animation power ceiling in the visual editor',async()=>{
    const editor=document.createElement('energy-flow-card-editor') as Card;
    editor.setConfig({type:'custom:energy-flow-card',solar_entity:'solar'});editor.hass=hass;
    document.body.append(editor);await editor.updateComplete;
    const form=editor.shadowRoot!.querySelector('ha-form')!;
    expect((form as unknown as {data:{animation_power_max:number}}).data.animation_power_max).toBe(10000);
    let config:CardConfig|undefined;
    editor.addEventListener('config-changed',(e:Event)=>config=(e as CustomEvent).detail.config);
    form.dispatchEvent(new CustomEvent('value-changed',{detail:{value:{animation_mode:'on',animation_power_max:20000}}}));
    expect(config).toMatchObject({solar_entity:'solar',animation:true,animation_power_max:20000});
    const card=document.createElement('energy-flow-card') as Card;
    expect(()=>card.setConfig({...config!,animation_power_max:0})).toThrow('positive number');
  });
  it('retains consumer bar elements for their entities when sorting changes',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',sort_by_power:true,animation:false,consumers:[{entity:'device',name:'Pump'},{entity:'other',name:'Car'}]});
    card.hass={states:{...hass.states,other:{state:'100',attributes:{unit_of_measurement:'W'}}}};
    document.body.append(card);await card.updateComplete;
    const first=card.shadowRoot!.querySelector('button.consumer')!;
    expect(first.textContent).toContain('Pump');
    card.hass={states:{...hass.states,other:{state:'1000',attributes:{unit_of_measurement:'W'}}}};
    await card.updateComplete;
    expect(card.shadowRoot!.querySelectorAll('button.consumer')[1]).toBe(first);
  });
  it('re-renders only when a displayed entity, its registry entry, or the connection changes',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',animation:false,solar_entity:'solar',battery:{entity:'battery'},battery_soc_entity:'soc',consumers:[{entity:'device'}]});
    const w=(n:number)=>({state:String(n),attributes:{unit_of_measurement:'W'}});
    let current:Hass={connected:true,entities:{},states:{...hass.states,battery:w(100),soc:{state:'50',attributes:{}},light:w(1)}};
    card.hass=current;document.body.append(card);await card.updateComplete;
    const render=vi.spyOn(card as unknown as {render():unknown},'render');
    const send=async(patch:Partial<Hass>)=>{render.mockClear();current={...current,...patch};card.hass=current;await card.updateComplete;return render.mock.calls.length;};
    expect(await send({states:{...current.states,light:w(2)}})).toBe(0);
    for(const id of ['solar','battery','soc','device']) expect(await send({states:{...current.states,[id]:w(60)}}),id).toBe(1);
    expect(await send({entities:{device:{icon:'mdi:pump'}}})).toBe(1);
    expect(await send({connected:false})).toBe(1);
    expect(card.shadowRoot!.querySelector('.live')!.textContent).toBe('Disconnected');
    // Reattaching restarts the animator, so it needs a render without new readings.
    card.remove();document.body.append(card);
    expect(await send({states:{...current.states,light:w(3)}})).toBe(1);
  });
  it('expires the balance hold while only unrelated entities change',async()=>{
    vi.useFakeTimers();
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',animation:false,grid:{entity:'grid'}});
    const w=(n:number)=>({state:String(n),attributes:{unit_of_measurement:'W'}});
    card.hass={states:{grid:w(100)}};document.body.append(card);await card.updateComplete;
    const grid=w(-100);
    for(let i=0;i<4;i++){card.hass={states:{grid,light:w(i)}};await card.updateComplete;await vi.advanceTimersByTimeAsync(1000);await card.updateComplete;}
    expect(card.shadowRoot!.querySelector('.warning')!.textContent).toContain('Measurements do not balance');
  });
  it('claims to be live only while every source reports',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',grid:{entity:'grid'}});
    const grid={state:'100',attributes:{unit_of_measurement:'W'}};
    card.hass={states:{...hass.states,grid}};document.body.append(card);await card.updateComplete;
    const live=()=>card.shadowRoot!.querySelector('.live')!;
    expect(live().textContent).toBe('Live');expect(live().classList.contains('not-live')).toBe(false);
    card.hass={states:{solar:{...hass.states.solar,state:'unavailable'},grid}};await card.updateComplete;
    expect(live().textContent).toBe('Incomplete');expect(live().classList.contains('not-live')).toBe(true);
  });
  it('shows only configured sources in the diagram and the mix',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    const states=Object.fromEntries(['solar','grid','battery'].map(id=>[id,{state:'100',attributes:{unit_of_measurement:'W'}}]));
    const shown=async(config:Partial<CardConfig>)=>{
      card.setConfig({type:'custom:energy-flow-card',animation:false,...config});card.hass={states};
      if(!card.isConnected) document.body.append(card);
      await card.updateComplete;
      const root=card.shadowRoot!;
      const [,top,,height]=root.querySelector('.diagram')!.getAttribute('viewBox')!.split(' ').map(Number);
      return {nodes:Array.from(root.querySelectorAll('.label')).map(l=>l.textContent),flows:root.querySelectorAll('[data-flow]').length,legend:root.querySelectorAll('.legend > span').length,top,height};
    };
    expect(await shown({solar_entity:'solar',grid:{entity:'grid'},battery:{entity:'battery'}})).toEqual({nodes:['Solar','Grid','Home','Battery'],flows:4,legend:3,top:0,height:540});
    const gridOnly=await shown({grid:{entity:'grid'}});
    expect(gridOnly).toMatchObject({nodes:['Grid','Home'],flows:2,legend:1});
    expect(gridOnly.top).toBeGreaterThan(100);expect(gridOnly.height).toBeLessThan(260);
    expect(await shown({solar_entity:'solar',grid:{entity:''}})).toMatchObject({nodes:['Solar','Home'],flows:2,legend:1});
  });
  it('keeps defaults out of the saved configuration',async()=>{
    const {form,saved}=await generalForm({type:'custom:energy-flow-card',solar_entity:'solar'});
    form.change({title:'Energie'});
    expect(saved()).toEqual({type:'custom:energy-flow-card',solar_entity:'solar',title:'Energie'});
    form.change({battery_soc_low:25});expect(saved()).toMatchObject({battery_soc_low:25});
    form.change({battery_soc_low:undefined});expect(saved()).not.toHaveProperty('battery_soc_low');
    const explicit=await generalForm({type:'custom:energy-flow-card',battery_soc_low:20});
    explicit.form.change({title:'x'});expect(explicit.saved()).toMatchObject({battery_soc_low:20});
  });
  it('explains invalid numbers without ever saving a configuration the card rejects',async()=>{
    const {editor,form,saved,history}=await generalForm({type:'custom:energy-flow-card',battery_soc_low:10});
    form.change({battery_soc_low:85});await editor.updateComplete;
    expect(saved()).toMatchObject({battery_soc_low:10});
    expect(form.el.data).toMatchObject({battery_soc_low:85});
    expect(form.el.error).toHaveProperty('battery_soc_low');
    form.change({battery_soc_high:9});form.change({battery_soc_high:95});await editor.updateComplete;
    expect(saved()).toMatchObject({battery_soc_low:85,battery_soc_high:95});
    expect(form.el.error).toEqual({});
    form.change({animation_power_max:0});await editor.updateComplete;
    expect(saved()).not.toHaveProperty('animation_power_max');
    expect(form.el.error).toHaveProperty('animation_power_max');
    const card=document.createElement('energy-flow-card') as Card;
    for(const config of history) expect(()=>card.setConfig(config)).not.toThrow();
    // An outside edit, such as YAML, replaces what was typed.
    editor.setConfig({type:'custom:energy-flow-card',battery_soc_low:30});await editor.updateComplete;
    expect(form.el.data).toMatchObject({battery_soc_low:30,battery_soc_high:80,animation_power_max:10000});
  });
  it('saves consumer colors only once they are complete and can clear them',async()=>{
    const {editor,saved,history}=await generalForm({type:'custom:energy-flow-card',consumers:[{entity:'a'},{entity:'b',name:'B',color:'#123456'}]});
    const type=(id:string,value:string)=>{const input=editor.shadowRoot!.querySelector(id) as HTMLInputElement;input.value=value;input.dispatchEvent(new Event('input'));input.dispatchEvent(new Event('change'));};
    type('#hex-consumer-0','#F');expect(history).toHaveLength(0);
    type('#hex-consumer-0','#F00');expect(saved()!.consumers![0]).toEqual({entity:'a',color:'#F00'});
    type('#hex-consumer-1','');expect(saved()!.consumers![1]).toEqual({entity:'b',name:'B'});
  });
  it('offers only sensors with a supported power unit as new consumers',async()=>{
    const {editor}=await generalForm({type:'custom:energy-flow-card'});
    expect((editor.shadowRoot!.querySelector('ha-entity-picker') as unknown as {includeUnitOfMeasurement:string[]}).includeUnitOfMeasurement).toEqual(['mW','W','kW','MW']);
  });
  it('follows the language and number format of the Home Assistant user',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    card.setConfig({type:'custom:energy-flow-card',animation:false,solar_entity:'solar',grid:{entity:'grid'},consumers:[{entity:'device'}]});
    const states={...hass.states,grid:{state:'0',attributes:{unit_of_measurement:'W'}}};
    card.hass={states,locale:{language:'de',number_format:'language'}};document.body.append(card);await card.updateComplete;
    const text=()=>card.shadowRoot!.textContent!;
    for(const expected of ['Energie live','2,50 kW','Haus','Netz','Inaktiv','1 Gerät','Sonstiger Verbrauch','20\u00a0%']) expect(text()).toContain(expected);
    // Changing only the profile settings must re-render as well.
    card.hass={states,locale:{language:'de',number_format:'comma_decimal'}};await card.updateComplete;
    expect(text()).toContain('2.50 kW');
    card.hass={states,locale:{language:'en',number_format:'language'}};await card.updateComplete;
    expect(text()).toContain('Other consumption');
  });
  it('hides sections on request but never hides problems',async()=>{
    const card=document.createElement('energy-flow-card') as Card & {getCardSize():number;getGridOptions():object};
    const config:CardConfig={type:'custom:energy-flow-card',animation:false,solar_entity:'solar',consumers:[{entity:'device'}]};
    card.setConfig(config);const full=card.getCardSize();
    card.setConfig({...config,layout:'compact',show_header:false,show_sources:false,show_consumers:false});
    expect(card.getCardSize()).toBeLessThan(full);expect(card.getGridOptions()).toEqual({columns:12,min_columns:9});
    card.hass=hass;document.body.append(card);await card.updateComplete;
    const root=card.shadowRoot!;
    for(const selector of ['header','.mix','.consumers','.warning']) expect(root.querySelector(selector),selector).toBeNull();
    expect(root.querySelector('ha-card')!.classList.contains('compact')).toBe(true);
    card.hass={states:{}};await card.updateComplete;
    expect(root.querySelector('header')!.textContent).toContain('Incomplete');
    expect(root.querySelector('h2')).toBeNull();expect(root.querySelector('.warning')).not.toBeNull();
    expect(()=>card.setConfig({...config,layout:'tiny' as 'compact'})).toThrow('Layout');
  });
  it('starts with energy dashboard sensors and works without any',async()=>{
    const type=customElements.get('energy-flow-card') as unknown as {getStubConfig(hass?:Hass):Promise<CardConfig>};
    const callWS=vi.fn(async()=>({energy_sources:[{type:'solar',stat_rate:'solar'}],device_consumption:[]}));
    expect(await type.getStubConfig({...hass,callWS} as unknown as Hass)).toEqual({type:'custom:energy-flow-card',solar_entity:'solar',consumers:[]});
    expect(callWS).toHaveBeenCalledWith({type:'energy/get_prefs'});
    expect(await type.getStubConfig()).toEqual({type:'custom:energy-flow-card',consumers:[]});
  });
  it('detects missing sensors from the editor without replacing existing ones',async()=>{
    const {editor,saved,history}=await generalForm({type:'custom:energy-flow-card',solar_entity:'mine'});
    const w={state:'1',attributes:{unit_of_measurement:'W'}};
    const callWS=async()=>({energy_sources:[{type:'solar',stat_rate:'solar'},{type:'grid',stat_rate:'grid'}],device_consumption:[]});
    editor.hass={states:{...hass.states,grid:w},callWS} as unknown as Hass;await editor.updateComplete;
    const button=editor.shadowRoot!.querySelector<HTMLButtonElement>('.detect button')!;
    const notice=()=>editor.shadowRoot!.querySelector('.notice')!.textContent;
    button.click();await vi.waitFor(()=>expect(notice()).toContain('Grid'));
    expect(saved()).toEqual({type:'custom:energy-flow-card',solar_entity:'mine',grid:{entity:'grid'}});
    button.click();await vi.waitFor(()=>expect(notice()).toContain('No additional'));
    expect(history).toHaveLength(1);
  });
  it('shows energy today, its ratios, and what is missing',async()=>{
    const changes:Record<string,object>={'sensor.pv':{change:10},'sensor.in':{change:2},'sensor.out':{change:4},'sensor.bad':{}};
    const callWS=vi.fn(async(m:{statistic_id:string;statistic_ids?:string[]})=>m.statistic_ids ? m.statistic_ids.filter(id=>id!=='sensor.bad').map(id=>({statistic_id:id,has_sum:true})) : changes[m.statistic_id]);
    const card=document.createElement('energy-flow-card') as Card;
    const config:CardConfig={type:'custom:energy-flow-card',animation:false,solar_entity:'solar',grid:{entity:'grid'},energy:{solar:'sensor.pv',grid_import:'sensor.in',grid_export:'sensor.out'}};
    const w={state:'0',attributes:{unit_of_measurement:'W'}};
    card.setConfig(config);card.hass={states:{...hass.states,grid:w,'sensor.pv':w},callWS} as unknown as Hass;
    document.body.append(card);await card.updateComplete;
    const today=()=>card.shadowRoot!.querySelector('.today')?.textContent!.replace(/\s+/g,' ');
    expect(today()).toContain('Consumed—');
    await vi.waitFor(()=>expect(today()).toContain('Consumed8.0 kWh'));
    expect(today()).toContain('Self-sufficiency75%');expect(today()).toContain('Self-consumption60%');
    const opened:string[]=[];card.addEventListener('hass-more-info',e=>opened.push((e as CustomEvent).detail.entityId));
    card.shadowRoot!.querySelector<HTMLElement>('button.tile')!.click();expect(opened).toEqual(['sensor.pv']);
    card.setConfig({...config,energy:{solar:'sensor.pv',grid_import:'sensor.bad'}});await card.updateComplete;
    await vi.waitFor(()=>expect(today()).toContain('No statistics recorded for sensor.bad'));
    expect(today()).toContain('additional energy sensors: Exported energy');expect(today()).not.toContain('Consumed');
    const calls=callWS.mock.calls.length;
    card.setConfig({...config,show_energy:false});await card.updateComplete;
    expect(today()).toBeUndefined();expect(callWS.mock.calls.length).toBe(calls);
  });
  it('replaces the battery status with a remaining time and announces both',async()=>{
    const card=document.createElement('energy-flow-card') as Card;
    const config:CardConfig={type:'custom:energy-flow-card',animation:false,battery:{entity:'battery'},battery_soc_entity:'soc',battery_capacity:10};
    const states=(watts:number)=>({battery:{state:String(watts),attributes:{unit_of_measurement:'W'}},soc:{state:'50',attributes:{unit_of_measurement:'%'}}});
    card.setConfig(config);card.hass={states:states(1000)};document.body.append(card);await card.updateComplete;
    const label=()=>card.shadowRoot!.querySelector('.battery-status-label')!.textContent;
    expect(label()).toBe('Empty in 5 h');
    expect(card.shadowRoot!.querySelector('[aria-label^="Battery:"]')!.getAttribute('aria-label')).toContain('Discharging, Empty in 5 h');
    card.setConfig({...config,battery_reserve:10});await card.updateComplete;expect(label()).toBe('At reserve in 4 h');
    card.setConfig(config);card.hass={states:states(-2000)};await card.updateComplete;expect(label()).toBe('Full in 2 h 30 min');
    card.hass={states:states(0)};await card.updateComplete;expect(label()).toBe('Idle');
    for(const bad of [{battery_capacity:0},{battery_reserve:100},{battery_reserve:-1}]) expect(()=>card.setConfig({...config,...bad})).toThrow('Battery');
  });
  it('keeps a detected battery capacity after the general form was edited',async()=>{
    const {editor,form,saved}=await generalForm({type:'custom:energy-flow-card'});
    form.change({title:'a'});
    editor.hass={...hass,callWS:async()=>({energy_sources:[{type:'battery',capacity:7.7}]})} as unknown as Hass;await editor.updateComplete;
    editor.shadowRoot!.querySelector<HTMLButtonElement>('.detect button')!.click();
    await vi.waitFor(()=>expect(saved()).toMatchObject({battery_capacity:7.7}));await editor.updateComplete;
    expect(form.el.data).toMatchObject({battery_capacity:7.7});
    form.change({title:'b'});expect(saved()).toMatchObject({title:'b',battery_capacity:7.7});
  });
  it('edits and removes the separate meter',async()=>{
    const {editor,saved}=await generalForm({type:'x',solar_entity:'solar'});
    const section=()=>Array.from(editor.shadowRoot!.querySelectorAll('details')).find(el=>el.querySelector('summary')!.textContent==='Separate meter')!;
    const send=(value:unknown)=>{section().querySelector('ha-form')!.dispatchEvent(new CustomEvent('value-changed',{detail:{value}}));return editor.updateComplete;};
    await send({entity:'pump',name:'Heat pump',icon:'',energy:undefined});
    expect(saved()).toEqual({type:'x',solar_entity:'solar',separate_meter:{entity:'pump',name:'Heat pump'}});
    const hex=()=>section().querySelector('#hex-separate') as HTMLInputElement;
    hex().value='#abcdef';hex().dispatchEvent(new Event('change'));await editor.updateComplete;expect(saved()!.separate_meter!.color).toBe('#abcdef');
    hex().value='';hex().dispatchEvent(new Event('change'));await editor.updateComplete;expect(saved()!.separate_meter).not.toHaveProperty('color');
    await send({entity:'',name:''});expect(saved()).toEqual({type:'x',solar_entity:'solar'});
  });
  it('edits solar plants without saving what the card rejects',async()=>{
    const {editor,saved}=await generalForm({type:'x',solar_entity:'solar',solar_sources:[{entity:'a'}]});
    const list=()=>Array.from(editor.shadowRoot!.querySelectorAll('details')).find(el=>el.querySelector('summary')!.textContent==='Solar plants')!;
    const send=(el:Element,value:unknown)=>{el.dispatchEvent(new CustomEvent('value-changed',{detail:{value}}));return editor.updateComplete;};
    await send(list().querySelector('ha-entity-picker')!,'b');await send(list().querySelector('ha-entity-picker')!,'a');
    expect(saved()).toMatchObject({solar_entity:'solar',solar_sources:[{entity:'a'},{entity:'b'}]});
    const form=()=>list().querySelectorAll('ha-form')[1];
    await send(form(),{entity:'b',name:'Balcony',peak:.8,energy:'e'});expect(saved()!.solar_sources![1]).toEqual({entity:'b',name:'Balcony',peak:.8,energy:'e'});
    await send(form(),{entity:'b',peak:0});expect(saved()!.solar_sources![1]).not.toHaveProperty('peak');
    await send(form(),{entity:''});expect(saved()!.solar_sources![1].entity).toBe('b');
    list().querySelectorAll<HTMLElement>('.actions button')[2].click();await editor.updateComplete;
    expect(saved()!.solar_sources!.map(s=>s.entity)).toEqual(['b','a']);
    const hex=list().querySelector('#hex-plant-0') as HTMLInputElement;hex.value='#abcdef';hex.dispatchEvent(new Event('change'));await editor.updateComplete;
    expect(saved()!.solar_sources![0].color).toBe('#abcdef');expect(saved()!.consumers).toBeUndefined();
  });
  it('does not save a consumer without a sensor',async()=>{
    const {editor,history,saved}=await generalForm({type:'custom:energy-flow-card',consumers:[{entity:'a',name:'A'}]});
    const consumer=editor.shadowRoot!.querySelector('.consumer ha-form')!;
    const send=(value:object)=>consumer.dispatchEvent(new CustomEvent('value-changed',{detail:{value}}));
    send({entity:undefined,name:'A'});expect(history).toHaveLength(0);
    send({entity:'b',name:'A'});expect(saved()!.consumers).toEqual([{entity:'b',name:'A'}]);
  });
  it('edits energy meters and battery capacity',async()=>{
    const {editor,form,saved}=await generalForm({type:'custom:energy-flow-card',energy:{solar:'a'}});
    form.change({battery_capacity:0});await editor.updateComplete;
    expect(saved()).not.toHaveProperty('battery_capacity');expect(form.el.error).toHaveProperty('battery_capacity');
    form.change({battery_capacity:7.7});expect(saved()).toMatchObject({battery_capacity:7.7});expect(saved()).not.toHaveProperty('battery_reserve');
    await editor.updateComplete;
    const meters=Array.from(editor.shadowRoot!.querySelectorAll('details ha-form')).at(-1)! as unknown as HTMLElement & {data:object};
    expect(meters.data).toMatchObject({solar:['a'],grid_import:[]});
    const send=(value:object)=>meters.dispatchEvent(new CustomEvent('value-changed',{detail:{value}}));
    send({solar:['a'],grid_import:['ht','nt'],grid_export:[]});
    expect(saved()!.energy).toEqual({solar:'a',grid_import:['ht','nt']});
    send({solar:[],grid_import:[]});expect(saved()).not.toHaveProperty('energy');expect(saved()).toMatchObject({battery_capacity:7.7});
  });
  it('tolerates the resource being loaded twice',async()=>{
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
    const cards=()=>(window as unknown as {customCards:unknown[]}).customCards.length;
    const before=cards();vi.resetModules();
    await expect(import('./energy-flow-card')).resolves.toBeDefined();
    expect(cards()).toBe(before);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('more than once'));
    warn.mockRestore();
  });
  it('saves explicit motion preferences and can restore the device default without losing sensors',async()=>{
    const editor=document.createElement('energy-flow-card-editor') as Card;
    editor.setConfig({type:'custom:energy-flow-card',solar_entity:'solar',animation:false});
    editor.hass=hass;document.body.append(editor);await editor.updateComplete;
    let changed: CardConfig | undefined;
    editor.addEventListener('config-changed',(e:Event)=>{changed=(e as CustomEvent).detail.config;});
    const form=editor.shadowRoot!.querySelector('ha-form')!;
    expect((form as unknown as {data:{animation_mode:string}}).data.animation_mode).toBe('off');
    for(const [mode,expected] of [['on',true],['off',false],['auto',undefined]] as const){
      form.dispatchEvent(new CustomEvent('value-changed',{detail:{value:{animation_mode:mode}}}));
      await editor.updateComplete;
      expect(changed?.animation).toBe(expected);
      expect(changed?.solar_entity).toBe('solar');
      expect(changed).not.toHaveProperty('animation_mode');
      if(mode==='auto') expect(changed).not.toHaveProperty('animation');
    }
  });
  describe('diagram appearance',()=>{
    const w=(n:number|string,unit='W')=>({state:String(n),attributes:{unit_of_measurement:unit}});
    const show=async(values:Record<string,number|string>,config:Partial<CardConfig>={},sun='above_horizon')=>{
      const card=document.createElement('energy-flow-card') as Card;
      card.setConfig({type:'custom:energy-flow-card',animation:false,solar_entity:'solar',grid:{entity:'grid'},battery:{entity:'battery'},battery_soc_entity:'soc',...config});
      const send=async(next:Record<string,number|string>,at=sun)=>{card.hass={states:{...Object.fromEntries(Object.entries(next).map(([id,v])=>[id,w(v,id==='soc'?'%':'W')])),'sun.sun':{state:at,attributes:{}}}};await card.updateComplete;};
      document.body.append(card);await send(values);
      const root=card.shadowRoot!;
      return {root,send,node:(name:string)=>root.querySelector(`[aria-label^="${name}:"]`)!};
    };
    it('draws the state of charge as a ring and marks charging',async()=>{
      const {root,send}=await show({solar:3000,grid:0,battery:-1000,soc:62});
      expect(root.querySelector('.charge-ring')!.getAttribute('stroke-dasharray')).toBe('62 38');
      expect(root.querySelector('.charge-spark')).not.toBeNull();
      await send({solar:0,grid:0,battery:1000,soc:62});expect(root.querySelector('.charge-spark')).toBeNull();
      await send({solar:0,grid:500,battery:0,soc:'unavailable'});
      expect(root.querySelector('.charge-ring')).toBeNull();expect(root.querySelector('.outline-ring-track')).not.toBeNull();
      const none=await show({solar:3000,grid:0,battery:-1000},{battery_soc_entity:undefined});
      expect(none.root.querySelector('.outline-ring-track')).toBeNull();expect(none.root.querySelector('.has-charge-ring')).toBeNull();
    });
    it('points an arrow into the charging and out of the discharging battery',async()=>{
      const {root,send}=await show({solar:3000,grid:0,battery:-1000,soc:62});
      const arrow=()=>root.querySelector('.battery-arrow')?.textContent;
      expect(arrow()).toBe('↓');expect(root.querySelector('.battery-charging .battery-arrow')).not.toBeNull();
      await send({solar:0,grid:0,battery:1000,soc:62});expect(arrow()).toBe('↑');expect(root.querySelector('.battery-discharging .battery-arrow')).not.toBeNull();
      await send({solar:0,grid:500,battery:0,soc:62});expect(arrow()).toBeUndefined();
      await send({solar:0,grid:500,battery:'unavailable',soc:62});expect(arrow()).toBeUndefined();
    });
    it('shows several solar plants as ring segments and tiles',async()=>{
      const solar_sources=[{entity:'roof',name:'Roof',peak:8},{entity:'b1',name:'Balcony',color:'#123456'},{entity:'b2',name:'Garage'}];
      const {root,send}=await show({solar:9999,roof:4000,b1:1000,b2:0,grid:0,battery:0},{solar_sources});
      const tiles=()=>Array.from(root.querySelectorAll('.plants .tile')).map(el=>el.textContent!.replace(/\s+/g,' ').trim());
      expect(root.querySelector('.flow-node .value')!.textContent).toBe('5.00 kW');
      expect(Array.from(root.querySelectorAll('.plant-ring')).map(el=>el.getAttribute('stroke'))).toEqual(['var(--ef-solar)','#123456']);
      expect(tiles()).toEqual(['Roof 4.00 kW 50%','Balcony 1.00 kW','Garage 0 W']);
      expect(root.querySelector('.load')!.getAttribute('aria-label')).toBe('50% of peak power');
      const opened:string[]=[];root.host.addEventListener('hass-more-info',e=>opened.push((e as CustomEvent).detail.entityId));
      root.querySelectorAll<HTMLElement>('.plants .tile')[1].click();expect(opened).toEqual(['b1']);
      await send({roof:4000,b1:'unavailable',b2:0,grid:0,battery:0});
      expect(tiles()[1]).toContain('Unavailable');expect(root.querySelector('.live')!.textContent).toBe('Incomplete');
      await send({roof:0,b1:'unavailable',b2:0,grid:300,battery:0},'below_horizon');
      expect(tiles()[1]).toContain('0 W');expect(root.querySelector('.live')!.textContent).toBe('Live');
      expect(root.querySelector('.plant-ring')).toBeNull();
      const hidden=await show({roof:1,b1:1,b2:1,grid:0,battery:0},{solar_sources,show_solar:false});expect(hidden.root.querySelector('.plants')).toBeNull();
      const single=await show({solar:3000,grid:0,battery:0});expect(single.root.querySelector('.plants,.plant-ring')).toBeNull();
    });
    it('shows a device on a separate meter below the grid and outside the home',async()=>{
      const config={separate_meter:{entity:'pump',name:'Heat pump',energy:'kwh'},consumers:[{entity:'pump'},{entity:'oven',name:'Oven'}]};
      const values={solar:2000,grid:0,battery:0,pump:1800,oven:500};
      const {root,send,node}=await show(values,config);
      const circle=()=>root.querySelector('.top-consumer.separate')!;
      expect(node('Home').getAttribute('aria-label')).toContain('2.00 kW');
      expect(circle().getAttribute('aria-label')).toContain('Heat pump: 1.80 kW');
      expect(root.querySelector('[data-flow="meter-flow"]')!.classList.contains('active')).toBe(true);
      // The grid supplies the device even while the house meter stands still.
      expect(node('Grid').classList.contains('idle')).toBe(false);expect(node('Grid').textContent).toContain('House meter');
      // Listed as a consumer as well, it would be subtracted from a total that does not contain it.
      expect(Array.from(root.querySelectorAll('.consumers .device-name')).map(el=>el.textContent)).toEqual(['Oven','Other consumption']);
      const row=root.querySelector<HTMLElement>('.separate-meter button')!;
      expect(row.textContent).toContain('1.80 kW');expect(row.textContent).toContain('Today');
      const opened:string[]=[];root.host.addEventListener('hass-more-info',e=>opened.push((e as CustomEvent).detail.entityId));
      row.click();(circle() as HTMLElement).click();expect(opened).toEqual(['pump','pump']);
      await send({...values,pump:0});expect(node('Grid').classList.contains('idle')).toBe(true);expect(circle().classList.contains('idle-consumer')).toBe(true);
      await send({...values,pump:'unavailable'});expect(circle().textContent).toContain('—');expect(row.textContent).toContain('Unavailable');
      expect(node('Home').getAttribute('aria-label')).toContain('2.00 kW');
      const hidden=await show(values,{...config,show_separate_meter:false});
      expect(hidden.root.querySelector('.separate-meter')).toBeNull();expect(hidden.root.querySelector('.top-consumer.separate')).not.toBeNull();
      const unset=await show(values,{separate_meter:{name:'Not chosen yet'}});expect(unset.root.querySelector('.separate,.separate-meter')).toBeNull();
      expect(()=>(document.createElement('energy-flow-card') as Card).setConfig({type:'x',separate_meter:{entity:'a',color:'red'}})).toThrow();
    });
    it('rejects incomplete solar plants',()=>{
      const card=document.createElement('energy-flow-card') as Card;
      for(const plant of [{},{entity:'a',color:'red'},{entity:'a',peak:0}]) expect(()=>card.setConfig({type:'x',solar_sources:[plant as never]})).toThrow();
    });
    it('splits the line into the home by source',async()=>{
      const {root,send}=await show({solar:2000,grid:1000,battery:1000,soc:50});
      const stripes=()=>Array.from(root.querySelectorAll<SVGPathElement>('.stripe')).map(el=>[el.dataset.source,parseFloat(/stroke-width:([\d.]+)/.exec(el.getAttribute('style')!)![1])] as const);
      const [solar,grid,battery]=stripes();
      expect([solar[0],grid[0],battery[0]]).toEqual(['solar','grid','battery']);
      expect(solar[1]/grid[1]).toBeCloseTo(2,1);expect(grid[1]).toBe(battery[1]);
      await send({solar:0,grid:0,battery:0,soc:50});expect(stripes()).toEqual([]);
    });
    it('dims idle sources only, and shows a moon only after sunset',async()=>{
      const {node,send}=await show({solar:0,grid:500,battery:0,soc:50},{},'below_horizon');
      const icon=()=>node('Solar').querySelector('.node-icon')!.getAttribute('data-icon');
      expect(['Solar','Grid','Battery','Home'].filter(n=>node(n).classList.contains('idle'))).toEqual(['Solar','Battery']);
      expect(node('Solar').textContent).toContain('Idle');expect(icon()).toBe('mdi:weather-night');
      const values={solar:0,grid:500,battery:0,soc:50};
      await send(values,'above_horizon');expect(icon()).toBe('mdi:solar-power-variant');
      await send({...values,solar:'unavailable'},'below_horizon');
      expect(node('Solar').classList.contains('idle')).toBe(false);expect(icon()).toBe('mdi:solar-power-variant');
    });
  });
});

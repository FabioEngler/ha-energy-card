import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import type { CardConfig, Hass } from '../src/power';
interface DemoWindow extends Window {
  card: HTMLElement & { hass:Hass; setConfig(config:CardConfig):void; updateComplete:Promise<unknown> };
  config: CardConfig; values:Record<string,number|string>; update():void; opened:string[];
}
let server:Server, url:string;
test.beforeAll(async()=>{
  const bundle=readFileSync('dist/ha-energy-card.js'),fixture=readFileSync('tests/fixture.html');
  server=createServer((req,res)=>{
    res.setHeader('Content-Type',req.url==='/card.js'?'text/javascript':'text/html');
    res.end(req.url==='/card.js'?bundle:fixture);
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  url=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
});
test.afterAll(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));});
test.beforeEach(async({page})=>{
  await page.goto(url);
  await expect(page.locator('.diagram[data-motion]')).toBeVisible();
});
async function update(page:Page,patch:Record<string,number|string>) {
  await page.evaluate(async patch=>{
    const w=window as unknown as DemoWindow;Object.assign(w.values,patch);w.update();await w.card.updateComplete;
  },patch);
}
async function configure(page:Page,patch:Partial<CardConfig>) {
  await page.evaluate(async patch=>{
    const w=window as unknown as DemoWindow;Object.assign(w.config,patch);w.card.setConfig(w.config);await w.card.updateComplete;
  },patch);
}
const particles=(page:Page,id='grid-flow')=>page.locator(`[data-flow="${id}"] .flow-particle`);
async function snapshot(page:Page,id='grid-flow') {
  return particles(page,id).evaluateAll(elements=>elements.map(el=>({
    pose:el.getAttribute('transform'),opacity:Number(el.getAttribute('opacity')),
  })));
}

test('keeps particle positions across readings and eases into a power increase',async({page})=>{
  await page.waitForTimeout(1000);
  const result=await page.evaluate(async()=>{
    const w=window as unknown as DemoWindow;
    const particles=Array.from(w.card.shadowRoot!.querySelectorAll('[data-flow="grid-flow"] .flow-particle'));
    const before=particles.map(p=>p.getAttribute('transform'));
    w.values.grid=10000;w.update();await w.card.updateComplete;
    return {before,after:particles.map(p=>p.getAttribute('transform')),same:particles.every(p=>p.isConnected)};
  });
  expect(result.same).toBe(true);expect(result.after).toEqual(result.before);
  const first=await snapshot(page);
  await expect.poll(()=>snapshot(page),{timeout:5000}).not.toEqual(first);
  // Updates remain immediate; only the decorative motion is eased.
  await expect(page.getByRole('button',{name:/Grid:/})).toHaveAttribute('aria-label',/10.00 kW/);
  await page.evaluate(()=>{const w=window as unknown as DemoWindow;(window as unknown as {interval:number}).interval=setInterval(w.update,40)});
  const duringUpdates=await snapshot(page);
  await expect.poll(()=>snapshot(page),{timeout:5000}).not.toEqual(duringUpdates);
  await page.evaluate(()=>clearInterval((window as unknown as {interval:number}).interval));
});

test('bounds particle density and brightness while showing uncapped power values',async({page})=>{
  await update(page,{grid:10});await page.waitForTimeout(1800);
  const low=await snapshot(page);
  expect(low.filter(p=>p.opacity>.05).length).toBeLessThanOrEqual(3);
  await update(page,{grid:10000});await page.waitForTimeout(1800);
  const high=await snapshot(page);
  expect(high.filter(p=>p.opacity>.05).length).toBeGreaterThanOrEqual(4);
  expect(high.every(p=>p.opacity<=.95)).toBe(true);
  await update(page,{grid:20000});await page.waitForTimeout(500);
  await expect(particles(page)).toHaveCount(6);
  expect((await snapshot(page)).every(p=>p.opacity<=.95)).toBe(true);
  await expect(page.getByRole('button',{name:/Grid:/})).toHaveAttribute('aria-label',/20.00 kW/);
  await configure(page,{animation_power_max:1000});
  await update(page,{grid:1000});await page.waitForTimeout(1200);
  expect((await snapshot(page)).filter(p=>p.opacity>.05).length).toBeGreaterThanOrEqual(4);
});

test('fades before reversing and then stops gracefully at zero',async({page})=>{
  await page.waitForTimeout(1200);
  const before=await snapshot(page);
  await update(page,{solar:10000,grid:-3000});
  const immediate=await snapshot(page);
  expect(immediate.every(p=>p.pose?.includes('rotate(0)'))).toBe(true);
  expect(immediate.some(p=>p.opacity>.05)).toBe(true);
  const atReversal=await page.evaluate(()=>new Promise<number[]>(resolve=>{
    const root=(window as unknown as DemoWindow).card.shadowRoot!;
    const read=()=>{
      const elements=Array.from(root.querySelectorAll('[data-flow="grid-flow"] .flow-particle'));
      if(elements[0].getAttribute('transform')?.includes('rotate(180)')) resolve(elements.map(p=>Number(p.getAttribute('opacity'))));
      else requestAnimationFrame(read);
    };read();
  }));
  expect(Math.max(...atReversal)).toBeLessThan(.08);
  await page.waitForTimeout(900);
  expect((await snapshot(page)).some(p=>p.opacity>.2)).toBe(true);
  expect(await snapshot(page)).not.toEqual(before);
  await update(page,{grid:0});
  expect((await snapshot(page)).some(p=>p.opacity>0)).toBe(true);
  await expect.poll(async()=>Math.max(...(await snapshot(page)).map(p=>p.opacity))).toBe(0);
});

test('crops missing sources without clipping the remaining nodes',async({page})=>{
  await configure(page,{animation:false,solar_entity:undefined,battery:undefined,show_top_consumers:false});
  await expect(page.locator('.flow-node')).toHaveCount(2);
  for(const width of [320,390,900]) {
    await page.setViewportSize({width,height:1000});
    await expect.poll(()=>page.locator('.diagram').evaluate(diagram=>{
      const box=diagram.getBoundingClientRect(),root=diagram.getRootNode() as ShadowRoot;
      return Array.from(root.querySelectorAll('.home-ring-track,.label,.node')).every(el=>{
        const r=el.getBoundingClientRect();return r.top>=box.top && r.bottom<=box.bottom && r.left>=box.left && r.right<=box.right;
      }) && box.height<300;
    })).toBe(true);
  }
});

test('compact layout is much shorter and keeps German labels inside their nodes',async({page})=>{
  await configure(page,{animation:false});
  await page.evaluate(()=>{
    const w=window as unknown as DemoWindow,update=w.update;
    w.update=()=>{update();w.card.hass={...w.card.hass,callWS:async(m:{statistic_ids?:string[]})=>m.statistic_ids ? m.statistic_ids.map(id=>({statistic_id:id,has_sum:true})) : {change:123.4},locale:{language:'de',number_format:'language'}};};
  });
  const height=()=>page.locator('energy-flow-card').evaluate(el=>el.getBoundingClientRect().height);
  for(const width of [320,390,900]) {
    await page.setViewportSize({width,height:1000});
    await configure(page,{layout:'normal',battery_capacity:20,energy:{solar:'pv',grid_import:'in',grid_export:'out',battery_charge:'c',battery_discharge:'d'}});await update(page,{solar:12345,battery:500});
    const normal=await height();
    await configure(page,{layout:'compact'});
    // Side by side, the normal layout has no spare space around the diagram either.
    expect(await height()).toBeLessThan(normal*(width>=700 ? .9 : .85));
    await expect(page.locator('.tile')).toHaveCount(6);
    expect(await page.locator('.tile').evaluateAll(tiles=>tiles.every(tile=>tile.scrollWidth<=tile.clientWidth))).toBe(true);
    for(const battery of [500,'unavailable']) {
      await update(page,{battery});
      await expect.poll(()=>page.locator('.diagram').evaluate(diagram=>{
        const box=diagram.getBoundingClientRect(),root=diagram.getRootNode() as ShadowRoot;
        const inside=(el:Element,outer:DOMRect)=>{const r=el.getBoundingClientRect();return r.top>=outer.top-1 && r.bottom<=outer.bottom+1 && r.left>=outer.left-1 && r.right<=outer.right+1;};
        return Array.from(root.querySelectorAll('.flow-node')).every(node=>{
          const circle=node.querySelector('.node')!.getBoundingClientRect();
          return Array.from(node.querySelectorAll('text')).every(text=>inside(text,box)) && Array.from(node.querySelectorAll('.value,.sub')).every(text=>inside(text,circle));
        });
      }),{message:`width ${width}, battery ${battery}`}).toBe(true);
    }
  }
});

test('blends particle endpoints into a gently changing junction halo',async({page})=>{
  await page.waitForTimeout(1000);
  const halo=page.locator('.junction-glow');
  expect(Number(await halo.getAttribute('opacity'))).toBeGreaterThan(0);
  const first=await halo.getAttribute('r');await page.waitForTimeout(200);
  expect(await halo.getAttribute('r')).not.toBe(first);
  await update(page,{solar:0,grid:0,battery:0,consumer:0,pump:0});
  await expect.poll(async()=>Number(await halo.getAttribute('opacity'))).toBe(0);
});

test('smooths consumer bars for 400 ms while updating numbers immediately',async({page})=>{
  await page.waitForTimeout(500);
  const row=page.locator('.consumers').getByRole('button',{name:/Washing machine/});
  const bar=row.locator('.track > span');
  const scale=()=>bar.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).a);
  const before=await scale();await update(page,{consumer:2000});
  await expect(row.locator('strong')).toHaveText('2.00 kW');
  await page.waitForTimeout(100);const during=await scale();
  expect(during).toBeGreaterThan(before);expect(during).toBeLessThan(2000/4500);
  await page.waitForTimeout(400);expect(await scale()).toBeCloseTo(2000/4500,4);
});

test('follows reduced motion, supports Always animate, and pauses when off screen',async({page})=>{
  await configure(page,{animation:undefined});await page.emulateMedia({reducedMotion:'reduce'});
  await expect(page.locator('.diagram')).not.toHaveAttribute('data-motion');
  await expect(page.locator('[data-flow="grid-flow"] .flow-particles')).toBeHidden();
  await expect(page.locator('[data-flow="grid-flow"] .flow-static')).toBeVisible();
  const stopped=await snapshot(page);await page.waitForTimeout(150);expect(await snapshot(page)).toEqual(stopped);
  await configure(page,{animation:true});await expect(page.locator('.diagram')).toHaveAttribute('data-motion');
  await page.waitForTimeout(150);expect(await snapshot(page)).not.toEqual(stopped);
  await configure(page,{animation:false});
  await expect(page.locator('.diagram')).not.toHaveAttribute('data-motion');
  const off=await snapshot(page);await page.waitForTimeout(150);expect(await snapshot(page)).toEqual(off);
  await configure(page,{animation:true});
  await page.evaluate(()=>{document.body.style.paddingTop='1500px'});await page.waitForTimeout(200);
  const hidden=await snapshot(page);await page.waitForTimeout(200);expect(await snapshot(page)).toEqual(hidden);
  await page.evaluate(()=>{document.body.style.paddingTop='0'});await page.waitForTimeout(200);
  expect(await snapshot(page)).not.toEqual(hidden);
  await page.evaluate(()=>{const w=window as unknown as DemoWindow;w.card.remove()});
  const detached=await page.evaluate(()=>(window as unknown as DemoWindow).card.shadowRoot!.querySelector('.flow-particle')!.getAttribute('transform'));
  await page.waitForTimeout(150);
  expect(await page.evaluate(()=>(window as unknown as DemoWindow).card.shadowRoot!.querySelector('.flow-particle')!.getAttribute('transform'))).toBe(detached);
});

test('preserves balance grace, offline indicators, tap actions, and responsive layout',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(String(error)));
  await page.locator('.consumers').getByRole('button',{name:/Washing machine/}).click();
  await page.getByRole('button',{name:/Solar:/}).focus();await page.keyboard.press('Enter');
  expect(await page.evaluate(()=>(window as unknown as DemoWindow).opened)).toEqual(['consumer','solar']);
  await update(page,{consumer:'unavailable'});await expect(page.locator('.offline-badge')).toHaveText('Offline');
  await expect(page.locator('.consumers').getByRole('button',{name:/Washing machine/}).locator('strong')).toHaveText('0 W');
  await update(page,{solar:5400,grid:-5590,battery:0});
  await expect(page.locator('.home-node .value')).toHaveText('4.50 kW');
  await expect(page.locator('.home-node .sub')).toHaveText('Updating');
  await page.waitForTimeout(3200);await expect(page.locator('.warning')).toContainText('Measurements do not balance');
  await update(page,{solar:5900});await expect(page.locator('.warning')).toHaveCount(0);
  for(const width of [320,425,900]) {
    await page.setViewportSize({width,height:1000});
    const layout=await page.locator('energy-flow-card').evaluate(el=>{
      const diagram=el.shadowRoot!.querySelector('.diagram')!.getBoundingClientRect();
      const circles=Array.from(el.shadowRoot!.querySelectorAll('.node')).map(el=>{const r=el.getBoundingClientRect();return r.x+r.width/2});
      return {center:diagram.x+diagram.width/2,circles,overflow:document.documentElement.scrollWidth>innerWidth};
    });
    expect(Math.abs((layout.circles[1]+layout.circles[2])/2-layout.center)).toBeLessThan(1);
    expect(layout.overflow).toBe(false);
  }
  expect(errors).toEqual([]);
});

test('keeps icons centered and text readable on narrow iPhone cards and after rotation',async({page})=>{
  await configure(page,{animation:false});
  await page.locator('energy-flow-card').evaluate(el=>{el.style.width='calc(100% - 16px)';el.style.margin='8px'});
  await expect(page.locator('.diagram foreignObject')).toHaveCount(0);
  for(const width of [320,390,430,844,390]) {
    await page.setViewportSize({width,height:1000});
    await expect.poll(async()=>page.locator('energy-flow-card').evaluate(el=>{
      const root=el.shadowRoot!,diagram=root.querySelector('.diagram') as SVGSVGElement;
      return Math.abs(Number(el.style.getPropertyValue('--ef-diagram-text-scale') || 1)-Math.max(1,520/diagram.getBoundingClientRect().width));
    })).toBeLessThan(.002);
    const geometry=await page.locator('energy-flow-card').evaluate(el=>{
      const root=el.shadowRoot!,diagram=root.querySelector('.diagram')!.getBoundingClientRect();
      const nodes=Array.from(root.querySelectorAll('.flow-node')).map(node=>{
        const circle=node.querySelector('.node')!.getBoundingClientRect();
        const iconElement=node.querySelector('.node-icon') as SVGSVGElement;
        const icon=iconElement.getBoundingClientRect();
        const parentMatrix=(node as SVGGraphicsElement).getScreenCTM()!;
        const iconSize=iconElement.width.baseVal.value*Math.hypot(parentMatrix.a,parentMatrix.b);
        const path=node.querySelector('.node-icon path')!.getBoundingClientRect();
        const valueBounds=node.querySelector('.value')!.getBoundingClientRect();
        const subBounds=node.querySelector('.sub')?.getBoundingClientRect();
        const fonts=Array.from(node.querySelectorAll<SVGTextElement>('text')).map(text=>{
          const matrix=text.getScreenCTM()!;
          const bounds=text.getBoundingClientRect();
          return {className:text.getAttribute('class'),size:parseFloat(getComputedStyle(text).fontSize)*Math.hypot(matrix.a,matrix.b),top:bounds.top,bottom:bounds.bottom};
        });
        // getBoundingClientRect ignores strokes, so add the ring's half width.
        const ring=node.querySelector('.home-ring-track');
        const ringBottom=ring ? ring.getBoundingClientRect().bottom+2*parentMatrix.a : circle.bottom;
        const labelBounds=node.querySelector('.label')!.getBoundingClientRect();
        const labelClear=labelBounds.top>=ringBottom-1 || labelBounds.bottom<=circle.top+1;
        return {labelClear,circle:circle.toJSON(),icon:icon.toJSON(),iconSize,path:path.toJSON(),valueBounds:valueBounds.toJSON(),subBounds:subBounds?.toJSON(),fonts,centerError:Math.abs(icon.x+icon.width/2-circle.x-circle.width/2)};
      });
      return {nodes,diagram:diagram.toJSON(),overflow:document.documentElement.scrollWidth>innerWidth};
    });
    expect(geometry.nodes).toHaveLength(4);
    for(const node of geometry.nodes) {
      expect(node.centerError).toBeLessThan(1);
      expect(node.labelClear).toBe(true);
      expect(node.circle.width).toBeGreaterThanOrEqual(83.9);
      for(const rect of [node.valueBounds,node.subBounds].filter(Boolean)) {
        expect(rect.left).toBeGreaterThan(node.circle.left+2);
        expect(rect.right).toBeLessThan(node.circle.right-2);
        expect(rect.bottom).toBeLessThan(node.circle.bottom-3);
      }
      expect(node.iconSize).toBeGreaterThanOrEqual(23.9);
      expect(node.path.width).toBeGreaterThan(5);expect(node.path.height).toBeGreaterThan(5);
      expect(node.icon.top).toBeGreaterThanOrEqual(node.circle.top-1);
      expect(node.icon.bottom).toBeLessThan(node.circle.bottom);
      for(const font of node.fonts) {
        expect(font.size).toBeGreaterThanOrEqual(font.className?.includes('value')?14.9:11.9);
        expect(font.top).toBeGreaterThanOrEqual(geometry.diagram.top-1);
        expect(font.bottom).toBeLessThanOrEqual(geometry.diagram.bottom+1);
      }
    }
    expect(geometry.overflow).toBe(false);
    const bodyFonts=await page.locator('.legend,.hint,.row small').evaluateAll(elements=>elements.map(el=>parseFloat(getComputedStyle(el).fontSize)));
    expect(bodyFonts.every(size=>size>=12)).toBe(true);
  }
  await update(page,{battery:-300,soc:80});
  await expect(page.locator('[aria-label^="Battery:"] .node-icon')).toHaveAttribute('data-icon','mdi:battery-charging-80');
  const battery=page.getByRole('button',{name:/Battery:/});
  if(await page.evaluate(()=>navigator.maxTouchPoints>0)) await battery.tap();
  else await battery.click();
  expect(await page.evaluate(()=>(window as unknown as DemoWindow).opened.at(-1))).toBe('battery');
});

 test('applies configured hex colors to circles, mix, particles, consumer bars, and battery glow',async({page})=>{
  await configure(page,{animation:false,colors:{solar:'#112233',grid:'#334455',home:'#556677',battery:'#778899',consumers:'#aa3399',charging:'#22aa44',discharging:'#dd2244'},consumers:[{entity:'consumer',name:'Washing machine',color:'#123abc'},{entity:'pump',name:'Heat pump'}]});
  const stroke=(name:string)=>page.locator(`[aria-label^="${name}:"] .node`).evaluate(el=>getComputedStyle(el).stroke);
  expect(await stroke('Solar')).toBe('rgb(17, 34, 51)');
  expect(await stroke('Home')).toBe('rgb(85, 102, 119)');
  expect(await page.locator('[data-flow="solar-flow"]').evaluate(el=>getComputedStyle(el).color)).toBe('rgb(17, 34, 51)');
  expect(await page.locator('.mix-bar div').first().evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(17, 34, 51)');
  expect(await page.locator('.consumers').getByRole('button',{name:/Washing machine/}).locator('.track span').evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(18, 58, 188)');
  expect(await page.locator('.consumers').getByRole('button',{name:/Heat pump/}).locator('.track span').evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(170, 51, 153)');
  await update(page,{battery:-300});expect(await stroke('Battery')).toBe('rgb(34, 170, 68)');
  await update(page,{battery:300});expect(await stroke('Battery')).toBe('rgb(221, 34, 68)');
  await configure(page,{colors:{}});expect(await stroke('Solar')).toBe('rgb(246, 189, 79)');
});

test('colors the battery icon by charge level independently of its charging glow',async({page})=>{
  const icon=page.locator('[aria-label^="Battery:"] .node-icon');
  const iconColor=()=>icon.evaluate(el=>getComputedStyle(el).color);
  await update(page,{soc:10,battery:-300});
  expect(await iconColor()).toBe('rgb(239, 83, 80)');
  expect(await page.locator('[aria-label^="Battery:"] .node').evaluate(el=>getComputedStyle(el).stroke)).toBe('rgb(74, 222, 128)');
  await update(page,{soc:20,battery:300});expect(await iconColor()).toBe('rgb(255, 179, 0)');
  await update(page,{soc:80});expect(await iconColor()).toBe('rgb(67, 160, 71)');
  await configure(page,{battery_soc_low:30,battery_soc_high:90,colors:{battery_low:'#112233',battery_medium:'#445566',battery_high:'#778899'}});
  expect(await iconColor()).toBe('rgb(68, 85, 102)');
  await update(page,{soc:29});expect(await iconColor()).toBe('rgb(17, 34, 51)');
  await update(page,{soc:90});expect(await iconColor()).toBe('rgb(119, 136, 153)');
  await update(page,{soc:'unavailable'});expect(await iconColor()).toBe('rgb(238, 238, 238)');
});

test('colors particles into the home in the proportions of their sources',async({page})=>{
  const fills=()=>page.locator('[data-flow="home-flow"] .flow-particle').evaluateAll(els=>els.map(el=>getComputedStyle(el).fill));
  const solar='rgb(246, 189, 79)',grid='rgb(169, 154, 247)';
  await update(page,{solar:5000,grid:5000,battery:0});
  await expect.poll(async()=>new Set((await fills()).filter(f=>f===solar||f===grid)).size).toBe(2);
  await update(page,{solar:0,grid:5000});
  await expect.poll(async()=>(await fills()).every(f=>f===grid)).toBe(true);
});

test('scales line thickness with power without moving the thin idle line',async({page})=>{
  const width=()=>page.locator('[data-flow="grid-flow"] .wire').evaluate(el=>parseFloat(getComputedStyle(el).strokeWidth));
  await update(page,{grid:0});await expect.poll(width).toBe(1.5);
  await update(page,{grid:1000});await page.waitForTimeout(700);const low=await width();
  await update(page,{grid:8000});await page.waitForTimeout(700);
  expect(low).toBeGreaterThan(3);expect(await width()).toBeGreaterThan(low*1.8);
});

test('runs a light along the charge ring only while charging and moving',async({page})=>{
  const spark=page.locator('.charge-spark');
  await update(page,{battery:-1000,soc:70});await expect(spark).toHaveCount(1);
  const first=await spark.getAttribute('transform');await page.waitForTimeout(200);
  expect(await spark.getAttribute('transform')).not.toBe(first);
  await configure(page,{animation:false});await expect(spark).toBeHidden();
  await configure(page,{animation:true});await update(page,{battery:500});await expect(spark).toHaveCount(0);
});

test('uses two columns only when wide enough and only with content for the second',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(String(error)));
  await configure(page,{animation:false});
  const columns=()=>page.locator('energy-flow-card').evaluate(el=>{
    const root=el.shadowRoot!,r=(s:string)=>root.querySelector(s)?.getBoundingClientRect();
    const main=r('.main')!,side=r('.side')!;
    return {card:el.getBoundingClientRect().width,beside:side.left>=main.right-1 && side.width>0,overflow:document.documentElement.scrollWidth>innerWidth,diagram:r('.diagram')!.width};
  });
  const at=async(width:number,beside:boolean)=>{
    await page.setViewportSize({width,height:1000});
    await expect.poll(columns).toMatchObject({card:width,beside,overflow:false});
    // The layout must also stay that way.
    await page.waitForTimeout(150);expect(await columns()).toMatchObject({card:width,beside});
  };
  await at(690,false);await at(720,true);expect((await columns()).diagram).toBeGreaterThan(300);
  // Between both limits the layout stays as it is.
  await at(685,true);await at(660,false);await at(1000,true);
  await expect.poll(()=>page.locator('energy-flow-card').evaluate(el=>{
    const width=el.shadowRoot!.querySelector('.diagram')!.getBoundingClientRect().width;
    return Math.abs(Number(el.style.getPropertyValue('--ef-diagram-text-scale')||1)-Math.max(1,520/width));
  })).toBeLessThan(.002);
  await configure(page,{show_consumers:false});
  expect((await columns()).beside).toBe(false);
  expect(errors).toEqual([]);
});

test('fills up to three columns evenly and returns to one',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(String(error)));
  const consumers=['consumer','pump','c3','c4','c5','c6'].map(entity=>({entity}));
  await configure(page,{animation:false,consumers,separate_meter:{entity:'heat'},energy:{solar:'e1',grid_import:'e2',grid_export:'e3',battery_charge:'e4',battery_discharge:'e5'},
    solar_sources:['solar','b1','b2','b3'].map((entity,i)=>({entity,name:`Wechselrichter ${i} mit langem Namen`}))});
  await update(page,{b1:400,b2:200,b3:100,c3:10,c4:0,c5:0,c6:0,heat:900});
  const layout=()=>page.locator('energy-flow-card').evaluate(el=>{
    const columns=Array.from(el.shadowRoot!.querySelectorAll('.columns > *')),box=(e:Element)=>e.getBoundingClientRect();
    return {
      beside:new Set(columns.map(c=>Math.round(box(c).left))).size,
      sections:columns.map(c=>Array.from(c.querySelectorAll('section')).map(s=>s.className)),
      free:Math.max(...columns.map(c=>box(c).bottom-box(c.lastElementChild!).bottom)),
      lonely:Array.from(el.shadowRoot!.querySelectorAll('.tiles')).some(t=>{const rows=Array.from(t.children).map(c=>Math.round(box(c).top)),last=rows.filter(y=>y===rows.at(-1)).length;return last!==rows.filter(y=>y===rows[0]).length;}),
      overflow:document.documentElement.scrollWidth>innerWidth || Array.from(el.shadowRoot!.querySelectorAll('.tile,.meter .row,.section-title')).some(e=>e.scrollWidth>e.clientWidth+1),
    };
  });
  const three=[['mix'],['plants','today','separate-meter'],['consumers']],two=[['mix','plants'],['today','separate-meter','consumers']];
  // A card across 36 grid columns of a sections dashboard is at least about 1024 px wide.
  for(const width of [1024,1280,1560]) {
    await page.setViewportSize({width,height:1000});
    await expect.poll(layout,{message:String(width)}).toMatchObject({beside:3,sections:three,lonely:false,overflow:false});
  }
  await page.setViewportSize({width:1280,height:1000});await expect.poll(async()=>(await layout()).free).toBeLessThan(130);
  await page.setViewportSize({width:830,height:1000});await expect.poll(layout).toMatchObject({beside:2,sections:two,lonely:false,overflow:false});expect((await layout()).free).toBeLessThan(130);
  await page.setViewportSize({width:390,height:1000});await expect.poll(layout).toMatchObject({beside:1,lonely:false,overflow:false});
  expect(errors).toEqual([]);
});

test('shows several solar plants and a battery arrow inside its node on any width',async({page})=>{
  await configure(page,{solar_sources:[{entity:'solar',name:'Dachanlage mit langem Namen',peak:8},{entity:'b1',name:'Balkon'},{entity:'b2',name:'Garage',peak:.8}]});
  await update(page,{solar:3000,b1:400,b2:200,grid:-900,battery:-12500});
  const arrow=page.locator('.battery-arrow');
  await expect(page.locator('.plant-ring')).toHaveCount(3);await expect(page.locator('.plants .tile')).toHaveCount(3);
  await expect(arrow).toHaveCSS('fill','rgb(74, 222, 128)');
  await page.locator('.plants .tile').nth(1).click();
  expect(await page.evaluate(()=>(window as unknown as DemoWindow).opened)).toEqual(['b1']);
  const problems=()=>page.locator('energy-flow-card').evaluate(el=>{
    const root=el.shadowRoot!,found:string[]=[],box=(e:Element)=>e.getBoundingClientRect();
    const battery=root.querySelector('.battery-charging')!,node=box(battery.querySelector('.node')!),value=box(battery.querySelector('.value')!);
    // The corners of arrow and value together must stay inside the round node.
    const x=node.x+node.width/2,y=node.y+node.height/2;
    for(const cx of [value.left,value.right]) for(const cy of [value.top+3,value.bottom-3]) if(Math.hypot(cx-x,cy-y)>node.width/2) found.push(`value outside at ${cx-x},${cy-y} of ${node.width/2}`);
    if(Math.abs((value.left+value.right)/2-x)>1.5) found.push('value not centered');
    for(const t of Array.from(root.querySelectorAll('.plants .tile'))) {const r=box(t);for(const c of Array.from(t.querySelectorAll('strong,small'))) if(box(c).right>r.right || box(c).left<r.left) found.push(`tile clips ${c.textContent}`);}
    return found;
  });
  for(const width of [320,390,600,720,1000]) for(const layout of ['normal','compact'] as const) {
    await page.setViewportSize({width,height:1000});await configure(page,{layout});
    await expect.poll(problems,{message:`${width} ${layout}`}).toEqual([]);
  }
  await update(page,{battery:1200});await expect(arrow).toHaveCSS('fill','rgb(251, 113, 133)');
  await update(page,{battery:0});await expect(arrow).toHaveCount(0);
});
test('shows the largest consumers at the home without overlaps on any width',async({page})=>{
  await configure(page,{consumers:[{entity:'consumer',name:'Waschmaschine im Keller'},{entity:'pump',name:'Wärmepumpe Erdgeschoss',color:'#ff7043'},{entity:'small',name:'Small'}]});
  await update(page,{consumer:11600,solar:12000,pump:950,small:20,battery:500});
  const top=page.locator('.top-consumer');
  await expect(top).toHaveCount(2);
  await expect(top.first().locator('strong')).toHaveText('11.6 kW');
  await expect(page.locator('[data-flow="consumer-1"]')).toHaveCSS('color','rgb(255, 112, 67)');
  await expect(particles(page,'consumer-0')).toHaveCount(2);
  const first=await snapshot(page,'consumer-0');await page.waitForTimeout(200);expect(await snapshot(page,'consumer-0')).not.toEqual(first);
  await top.first().click();
  expect(await page.evaluate(()=>(window as unknown as DemoWindow).opened)).toEqual(['consumer']);
  const crowded=()=>page.locator('energy-flow-card').evaluate(el=>{
    const root=el.shadowRoot!,problems:string[]=[],box=root.querySelector('.diagram')!.getBoundingClientRect();
    const circle=(e:Element)=>{const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,r:r.width/2};};
    const nodes=Array.from(root.querySelectorAll('.flow-node')).map(n=>circle(n.querySelector('.backing')??n.querySelector('.node')!));
    const home=circle(root.querySelector('.home-node .node')!);
    for(const c of Array.from(root.querySelectorAll('.top-consumer:not(.separate)')).map(circle)) if(Math.abs(c.x-home.x)>1) problems.push(`off the line by ${c.x-home.x}`);
    const labels=Array.from(root.querySelectorAll('.flow-node .label,.battery-status-label'));
    for(const button of Array.from(root.querySelectorAll('.top-consumer'))) {
      const c=circle(button),name=button.querySelector('.top-name')!.getBoundingClientRect(),value=button.querySelector('strong')!.getBoundingClientRect();
      if(c.r*2<43) problems.push(`small target ${c.r*2}`);
      if(value.width>c.r*2-4) problems.push(`value ${value.width} in ${c.r*2}`);
      if(name.top<box.top-1 || name.bottom>box.bottom+1 || name.left<box.left || name.right>box.right+1) problems.push('name outside');
      for(const n of nodes) if(Math.hypot(n.x-c.x,n.y-c.y)<n.r+c.r+4) problems.push(`circles overlap at ${n.x},${n.y}`);
      for(const l of labels) {
        const r=l.getBoundingClientRect(),dx=Math.max(r.left-c.x,0,c.x-r.right),dy=Math.max(r.top-c.y,0,c.y-r.bottom);
        if(Math.hypot(dx,dy)<c.r-3) problems.push(`circle covers ${l.textContent}`);
        if(r.left<name.right && name.left<r.right && r.top<name.bottom-1 && name.top<r.bottom-1) problems.push(`name covers ${l.textContent}`);
      }
    }
    return problems;
  });
  for(const width of [320,390,425,600,720,1000,1400]) for(const layout of ['normal','compact'] as const) for(const separate_meter of [undefined,{entity:'small',name:'Wärmepumpe mit langem Namen'}]) for(const sources of [{solar_entity:'solar',battery:{entity:'battery'}},{solar_entity:undefined,battery:undefined}]) {
    await page.setViewportSize({width,height:1000});await configure(page,{layout,battery_capacity:20,separate_meter,...sources});
    await expect(top).toHaveCount(separate_meter ? 3 : 2);
    await expect.poll(crowded,{message:`${width} ${layout} ${sources.solar_entity} ${separate_meter?.name}`}).toEqual([]);
  }
  // The grid supplies the separate meter directly, in the grid's color.
  await update(page,{small:11600});await expect(page.locator('[data-flow="meter-flow"]')).toHaveCSS('color','rgb(169, 154, 247)');
  await expect(particles(page,'meter-flow')).toHaveCount(2);
  const moving=await snapshot(page,'meter-flow');await page.waitForTimeout(200);expect(await snapshot(page,'meter-flow')).not.toEqual(moving);
  await configure(page,{separate_meter:undefined});
  // Switching devices off frees the places without resizing the diagram.
  const height=()=>page.locator('.diagram').evaluate(el=>el.getBoundingClientRect().height);
  const before=await height();await update(page,{consumer:0,pump:0,small:0});
  await expect(top).toHaveCount(0);await expect(page.locator('[data-flow^="consumer"]')).toHaveCount(0);expect(await height()).toBe(before);
  await update(page,{consumer:500,pump:300});await expect(top).toHaveCount(2);
  await configure(page,{show_top_consumers:false});await expect(top).toHaveCount(0);
});

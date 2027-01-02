import { DEFAULT_COLORS, isHexColor, plantColor, type ColorKey } from './colors';
import { LitElement, html, css, svg, nothing, type PropertyValues } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { calculate, configuredEntities, formatPower, isFlowConfigured, isSolarConfigured, isSunLow, separateMeter, solarSources, type CardConfig, type Hass } from './power';
import { batteryAppearance, batterySocBand, connectionStatus, formatShare, isIdle, solarIcon, stateOfCharge } from './presentation';
import { BalanceGracePeriod } from './balance';
import { FlowAnimator, FLOW_GEOMETRY, type ConsumerFlowId, type ConsumerFlows, type FlowId, type Line } from './flow-animator';
import { TOP_CONSUMERS, TopConsumers } from './top-consumers';
import { DEFAULT_ANIMATION_POWER_MAX, MAX_PARTICLES, powerEnvelope, wireWidth, type SourceShare } from './motion';
import { nodeIconPath } from './icons';
import { localizer, type Localizer } from './i18n';
import { BatteryPowerAverage, batteryRemaining, formatDuration } from './battery-time';
import { allEnergyIds, energyIds, energyMeters, energyToday, EnergyStatistics, type Changes, type EnergyKey } from './energy';
import { detectSensors, mergeSuggestion } from './detect';
import { balanceColumns, columnsFor, tileWidth } from './columns';
import './editor';

// The home ring is drawn outside the node circle: 7 units away, 4 units wide.
const HOME_RING_OFFSET = 7;
const HOME_RING_EDGE = HOME_RING_OFFSET + 2;
// Rings that replace a node's outline, for the battery's charge and for several
// solar plants: 2 units away, 6 units wide.
const OUTLINE_RING_OFFSET = 2;
const OUTLINE_RING_EDGE = OUTLINE_RING_OFFSET + 3;
// More would overlap on the short lines from the home to its consumers.
const SHORT_LINE_PARTICLES = 2;
const DIAGRAM_HEIGHT = 540;
const SOLAR_Y = 120;
const CENTER_Y = 250;
const BATTERY_Y = 380;
const HOME_X = 420;
const GRID_X = 100;

interface NodeOptions {
  entity?: string;
  home?: boolean;
  batteryStatus?: string;
  batteryLevel?: string;
  statusLabel?: string;
  /** Replaces the visible status label; both are announced. */
  statusDetail?: string;
  /** Moves the label to the left of a line that leaves the node downwards. */
  labelAside?: boolean;
  ring?: ReturnType<typeof calculate>['sources'];
  homePower?: number | null;
  idle?: boolean;
  /** Draws the charge ring; null while the sensor has no reading. */
  charge?: { soc: number | null; charging: boolean };
  plants?: ReturnType<typeof calculate>['plants'];
}

class EnergyFlowCard extends LitElement {
  static properties = { hass: { attribute: false }, config: { state: true }, diagramScale: { state: true }, columnCount: { state: true }, energyChanges: { state: true } };
  declare hass: Hass;
  declare config: CardConfig;
  private balanceGrace = new BalanceGracePeriod();
  private reading?: ReturnType<BalanceGracePeriod['update']>;
  private balanceTimer?: ReturnType<typeof setTimeout>;
  private flowAnimator = new FlowAnimator();
  private energyChanges: Changes = {};
  private energyStatistics = new EnergyStatistics(changes => { this.energyChanges = changes; });
  private batteryPower = new BatteryPowerAverage();
  private topConsumers = new TopConsumers();
  private top: ReturnType<TopConsumers['update']> = [];
  private averageBatteryPower: number | null = null;
  private renderedHass?: Hass;
  private get l(): Localizer { return localizer(this.hass); }
  private diagramScale = 1;
  /** Columns the card's width allows; fewer are used without enough sections. */
  private columnCount = 1;
  private diagram?: SVGSVGElement;
  private resizeObserver?: ResizeObserver;
  private observedWidth = -1;
  private layoutFrame?: number;
  private updateLayout() {
    const width = this.getBoundingClientRect().width;
    if (width) this.columnCount = columnsFor(width, this.columnCount);
    this.updateDiagramScale();
  }
  private updateDiagramScale() {
    const width = this.diagram?.getBoundingClientRect().width;
    if (!width) return;
    // SVG scales with the card, but text and icons keep readable CSS sizes.
    const scale = Math.max(1, 520 / width);
    // The HTML circles of the top consumers grow with a large diagram, like its SVG text.
    this.style.setProperty('--ef-diagram-zoom', Math.max(1, width / 520).toFixed(3));
    if (Math.abs(scale - this.diagramScale) > .001) {
      this.style.setProperty('--ef-diagram-text-scale', String(scale));
      this.diagramScale = scale;
    }
  }
  private clearBalanceTimer() {
    if (this.balanceTimer !== undefined) clearTimeout(this.balanceTimer);
    this.balanceTimer = undefined;
  }
  connectedCallback() {
    this.balanceGrace.reset();
    // Reattaching must resynchronize the diagram even if no reading changed.
    this.renderedHass = undefined;
    super.connectedCallback();
    this.flowAnimator.connect();
    this.energyStatistics.connect();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(entries => {
        const width = entries[0]?.contentRect.width;
        if (width !== undefined && Math.abs(width - this.observedWidth) > .1) {
          this.observedWidth = width;
          // Resizing the observed card inside its own observer is reported as a
          // ResizeObserver loop, so apply the new layout with the next frame.
          this.layoutFrame ??= requestAnimationFrame(() => {
            this.layoutFrame = undefined;
            this.updateLayout();
          });
        }
      });
      this.resizeObserver.observe(this);
    }
    this.requestUpdate();
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.clearBalanceTimer();
    this.balanceGrace.reset();
    this.flowAnimator.disconnect();
    this.energyStatistics.disconnect();
    this.batteryPower.reset();
    this.resizeObserver?.disconnect();
    if (this.layoutFrame !== undefined) cancelAnimationFrame(this.layoutFrame);
    this.layoutFrame = undefined;
    this.resizeObserver = undefined;
    this.diagram = undefined;
    this.observedWidth = -1;
  }
  /** Home Assistant replaces `hass` on every state change; ignore unrelated ones. */
  protected shouldUpdate(changed: PropertyValues) {
    const previous = this.renderedHass;
    if (!previous || !this.hass || !this.config || changed.size !== 1 || !changed.has('hass')) return true;
    const next = this.hass;
    return previous.connected !== next.connected || previous.config !== next.config || localizer(previous) !== localizer(next)
      || (isSolarConfigured(this.config) && (previous.states['sun.sun']?.state !== next.states['sun.sun']?.state || isSunLow(previous) !== isSunLow(next)))
      || configuredEntities(this.config).some(id => previous.states[id] !== next.states[id] || previous.entities?.[id] !== next.entities?.[id]);
  }
  protected willUpdate() {
    this.renderedHass = this.hass;
    this.clearBalanceTimer();
    if (!this.hass || !this.config) return;
    this.reading = this.balanceGrace.update(calculate(this.hass, this.config), Date.now());
    this.top = this.config.show_top_consumers === false ? [] : this.topConsumers.update(this.reading.consumers);
    const { battery } = this.reading;
    this.averageBatteryPower = this.batteryPower.update(battery ? battery.incoming - battery.outgoing : null, Date.now());
    this.energyStatistics.sync(this.hass, [...new Set([
      ...(this.config.show_energy === false ? [] : allEnergyIds(energyMeters(this.config))),
      ...(this.config.show_solar === false ? [] : solarSources(this.config).flatMap(plant => plant.energy || [])),
      ...(this.config.show_separate_meter === false ? [] : [separateMeter(this.config)?.energy ?? []].flat()),
    ])]);
    if (this.reading.recheckIn > 0 && this.isConnected) {
      this.balanceTimer = setTimeout(() => {
        this.balanceTimer = undefined;
        this.requestUpdate();
      }, this.reading.recheckIn);
    }
  }
  protected updated(changed: PropertyValues) {
    const m = this.reading;
    if (!m) return;
    const diagram = this.renderRoot.querySelector<SVGSVGElement>('.diagram');
    if (diagram !== (this.diagram ?? null)) {
      this.diagram = diagram ?? undefined;
      this.updateLayout();
    } else if (changed.has('config') || changed.has('columnCount')) {
      // The layout changes the diagram's width without resizing the card.
      this.updateDiagramScale();
    }
    this.flowAnimator.sync(diagram, {
      'solar-flow': m.solar,
      'grid-flow': m.grid ? m.grid.incoming - m.grid.outgoing : null,
      'battery-flow': m.battery ? m.battery.incoming - m.battery.outgoing : null,
      'home-flow': m.home,
    }, this.config.animation_power_max, this.config.animation, m.sources, stateOfCharge(this.hass, this.config.battery_soc_entity), this.consumerFlows());
  }
  static getConfigElement() { return document.createElement('energy-flow-card-editor'); }
  /** Start with the sensors of the energy dashboard instead of an empty card. */
  static async getStubConfig(hass?: Hass): Promise<CardConfig> {
    const empty: CardConfig = { type: 'custom:energy-flow-card', consumers: [] };
    return hass?.states ? mergeSuggestion(empty, await detectSensors(hass)).config : empty;
  }
  setConfig(config: CardConfig) {
    if (!config || typeof config !== 'object') throw new Error('A card configuration is required');
    if (config.consumers && (!Array.isArray(config.consumers) || config.consumers.some(c => !c.entity))) throw new Error('Each consumer needs an entity');
    if (config.solar_sources && (!Array.isArray(config.solar_sources) || config.solar_sources.some(s => !s?.entity))) throw new Error('Each solar source needs an entity');
    if (config.solar_sources?.some(s => s.color && !isHexColor(s.color))) throw new Error('Solar source colors must be hex codes such as #33AABB');
    if (config.solar_sources?.some(s => s.peak !== undefined && !(Number.isFinite(s.peak) && s.peak > 0))) throw new Error('Solar peak power must be a positive number in kWp');
    if (config.layout !== undefined && config.layout !== 'normal' && config.layout !== 'compact') throw new Error('Layout must be normal or compact');
    if (config.animation_power_max !== undefined && (!Number.isFinite(config.animation_power_max) || config.animation_power_max <= 0)) throw new Error('Animation power limit must be a positive number in watts');
    const low=config.battery_soc_low ?? 20, high=config.battery_soc_high ?? 80;
    if(!Number.isFinite(low) || !Number.isFinite(high) || low<0 || high>100 || low>=high) throw new Error('Battery thresholds require 0 <= low < high <= 100');
    if (config.battery_capacity !== undefined && !(Number.isFinite(config.battery_capacity) && config.battery_capacity > 0)) throw new Error('Battery capacity must be a positive number in kWh');
    if (config.battery_reserve !== undefined && !(config.battery_reserve >= 0 && config.battery_reserve < 100)) throw new Error('Battery reserve must be from 0 to 99 percent');
    for (const [key,value] of Object.entries(config.colors ?? {})) {
      if (!(Object.hasOwn(DEFAULT_COLORS,key)) || (value && !isHexColor(value))) throw new Error('Colors must be hex codes such as #33AABB');
    }
    if (config.consumers?.some(c => c.color && !isHexColor(c.color))) throw new Error('Consumer colors must be hex codes such as #33AABB');
    if (config.separate_meter?.color && !isHexColor(config.separate_meter.color)) throw new Error('The separate meter color must be a hex code such as #33AABB');
    for (const key of Object.keys(DEFAULT_COLORS) as ColorKey[]) {
      const value=config.colors?.[key];
      if (value) this.style.setProperty(`--ef-${key}`,value);
      else this.style.removeProperty(`--ef-${key}`);
    }
    this.clearBalanceTimer();
    this.balanceGrace.reset();
    this.batteryPower.reset();
    this.topConsumers.reset();
    // A device behind a separate meter cannot be part of the home's consumption as well.
    this.config = { ...config, consumers: (config.consumers ?? []).filter(c => c.entity !== config.separate_meter?.entity) };
  }
  /** Estimated height in units of 50 px for masonry dashboards. */
  getCardSize() {
    const c = this.config;
    const compact = c?.layout === 'compact';
    return (c?.show_header === false ? 0 : 1) + (compact ? 7 : 9) + (c?.show_sources === false ? 0 : 2)
      + (c?.show_energy === false || !c || !allEnergyIds(energyMeters(c)).length ? 0 : 3)
      + (!c || c.show_solar === false || !solarSources(c).length ? 0 : 1 + Math.ceil(solarSources(c).length / 2) * 1.5)
      + (!c || c.show_separate_meter === false || !separateMeter(c) ? 0 : 2)
      + (c?.show_consumers === false ? 0 : 2 + (c?.consumers?.length ?? 0));
  }
  /** Sections dashboards; fewer than 9 of 12 columns would clip the diagram. */
  getGridOptions() { return { columns: 12, min_columns: 9 }; }
  private connection(id: FlowId, power: number | null, color: string, sources: SourceShare[] = [], g: Line = FLOW_GEOMETRY[id as keyof typeof FLOW_GEOMETRY]) {
    const maxPower = this.config.animation_power_max ?? DEFAULT_ANIMATION_POWER_MAX;
    const visual = powerEnvelope(power, maxPower);
    const width = wireWidth(power, maxPower);
    const total = sources.reduce((sum, source) => sum + source.power, 0);
    // One stripe per source, side by side, for the line into the home.
    let edge = -width / 2;
    const stripes = visual.active && total > 0 ? sources.map(source => {
      const share = width * source.power / total;
      const center = edge + share / 2;
      edge += share;
      return svg`<path d=${`M${g.x1} ${g.y1} L${g.x2} ${g.y2}`} class="wire stripe" data-source=${source.key}
        style=${`stroke:${source.color};stroke-width:${share.toFixed(2)}px;transform:translateY(${center.toFixed(2)}px)`}/>`;
    }) : undefined;
    const angle = Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180 / Math.PI + (visual.direction < 0 ? 180 : 0);
    return svg`<g data-flow=${id} style=${`color:${color}`} aria-hidden="true" class=${`energy-flow ${visual.active ? 'active' : ''}`}>
      ${stripes ?? svg`<path d=${`M${g.x1} ${g.y1} L${g.x2} ${g.y2}`} class="wire" style=${`stroke-width:${width.toFixed(2)}px`}/>`}
      <path class="flow-static" d="M-4 -3 L0 0 L-4 3" opacity=${visual.active ? visual.brightness : 0}
        transform=${`translate(${(g.x1 + g.x2) / 2},${(g.y1 + g.y2) / 2}) rotate(${angle})`}/>
      <g class="flow-particles">${Array.from({ length: g.hubAtEnd === undefined ? SHORT_LINE_PARTICLES : MAX_PARTICLES }, () => svg`<g class="flow-particle" opacity="0">
        <circle cx="-9" r=".6" opacity=".15"/><circle cx="-6" r="1" opacity=".3"/><circle cx="-3" r="1.4" opacity=".55"/>
        <circle r="4" opacity=".12"/><circle r="2"/><circle r=".7" fill="white" opacity=".85"/>
      </g>`)}</g>
    </g>`;
  }
  private moreInfo(entity?: string) {
    if (entity) this.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId: entity }, bubbles: true, composed: true }));
  }
  private homeRing(sources: NonNullable<NodeOptions['ring']>, home: number | null, radius: number) {
    let offset = 0;
    return svg`<circle r=${radius} class="home-ring-track"/>
      ${sources.map(source => {
        const share = home && home > 0 ? source.power / home * 100 : 0;
        const start = offset;
        offset += share;
        return share > 0 ? svg`<circle r=${radius} pathLength="100" class="home-ring-segment" stroke=${source.color}
          stroke-dasharray=${`${share} ${100 - share}`} stroke-dashoffset=${-start} transform="rotate(-90)">
          <title>${this.l.text(source.key)}: ${formatPower(source.power, this.l)} (${this.l.text('estimated')})</title>
        </circle>` : nothing;
      })}`;
  }
  private chargeRing({ soc, charging }: NonNullable<NodeOptions['charge']>, radius: number) {
    return svg`<circle r=${radius} class="outline-ring-track"/>
      ${soc ? svg`<circle r=${radius} pathLength="100" class="charge-ring" stroke-dasharray=${`${soc} ${100 - soc}`} transform="rotate(-90)"/>` : nothing}
      ${soc && charging ? svg`<circle cy=${-radius} r="4.5" class="charge-spark" opacity="0"/>` : nothing}`;
  }
  private plantRing(plants: NonNullable<NodeOptions['plants']>, radius: number) {
    const total = plants.reduce((sum, plant) => sum + (plant.power ?? 0), 0);
    const active = plants.filter(plant => plant.power).length;
    // A small gap separates similar shades, but tiny shares stay visible.
    const gap = active > 1 ? 1.2 : 0;
    let offset = 0;
    return svg`<circle r=${radius} class="outline-ring-track"/>
      ${plants.map((plant, index) => {
        const share = total > 0 && plant.power ? plant.power / total * 100 : 0;
        const start = offset;
        offset += share;
        return share > 0 ? svg`<circle r=${radius} pathLength="100" class="plant-ring" stroke=${plantColor(index, plant.color)}
          stroke-dasharray=${`${Math.max(.6, share - gap)} 100`} stroke-dashoffset=${-start} transform="rotate(-90)">
          <title>${this.consumerName(plant)}: ${formatPower(plant.power, this.l)}</title></circle>` : nothing;
      })}`;
  }
  private nodeRadius(home = false) {
    return Math.max(home ? 64 : 52, (home ? 48 : 42) * this.diagramScale);
  }
  /** The circle of a top consumer: above the home in line with solar, or below in line with the battery. A separate meter mirrors the latter below the grid. */
  private consumerPlace(index: number) {
    const r = Math.max(36, 28 * this.diagramScale);
    const battery = this.nodeRadius() + (this.config.battery_soc_entity ? OUTLINE_RING_EDGE : 0);
    return { r, y: index === 0 ? SOLAR_Y - this.nodeRadius() + r : BATTERY_Y + battery - r };
  }
  private consumerFlows(): ConsumerFlows {
    const home = this.nodeRadius(true) + HOME_RING_EDGE;
    const meter = this.reading?.meter;
    const below = this.consumerPlace(1);
    const meterFlow: ConsumerFlows = meter && isFlowConfigured(this.config.grid)
      ? { 'meter-flow': { line: { x1: GRID_X, y1: CENTER_Y + this.nodeRadius(), x2: GRID_X, y2: below.y - below.r }, power: meter.power ?? 0 } } : {};
    return Object.assign(meterFlow, Object.fromEntries(this.top.flatMap((device, index) => {
      if (!device) return [];
      const { r, y } = this.consumerPlace(index);
      const line = index === 0 ? { x1: HOME_X, y1: CENTER_Y - home, x2: HOME_X, y2: y + r } : { x1: HOME_X, y1: CENTER_Y + home, x2: HOME_X, y2: y - r };
      return [[`consumer-${index}`, { line, power: device.power }]];
    })));
  }
  /** HTML instead of SVG: entity icons work everywhere, and long names end with an ellipsis. */
  private topConsumer(device: { entity: string; name?: string; icon?: string; color?: string; power: number | null }, index: number, top: number, height: number, separate = false) {
    const { r, y } = this.consumerPlace(index);
    const l = this.l;
    const name = this.consumerName(device);
    // Below, the battery's status text needs the space on the left.
    const label = 2 * (index === 0 || !isFlowConfigured(this.config.battery) ? 96 : Math.min(96, 156 - 63 * this.diagramScale));
    const power = device.power === null ? '—' : device.power >= 1000 ? `${l.number(device.power / 1000, 1)} kW` : formatPower(device.power, l);
    return html`<button type="button" class=${`top-consumer interactive ${index === 0 ? 'above' : 'below'} ${separate ? 'separate' : ''} ${isIdle(device.power) ? 'idle-consumer' : ''}`} title=${name}
      aria-label=${`${name}: ${formatPower(device.power, l)}. ${l.text('open_details')}`} @click=${() => this.moreInfo(device.entity)}
      style=${`left:${(separate ? GRID_X : HOME_X) / 5.2}%;top:${(y - top) / height * 100}%;width:${r / 2.6}%;--consumer-color:${device.color || (separate ? 'var(--ef-grid)' : 'var(--ef-consumers)')}`}>
      ${this.consumerIcon(device)}<strong>${power}</strong><span class="top-name" style=${`width:${label / r * 50}%`}>${name}</span></button>`;
  }
  private consumerName(device: { entity: string; name?: string }) {
    return device.name || String(this.hass.states[device.entity]?.attributes.friendly_name || device.entity);
  }
  private consumerIcon({ entity, icon }: { entity?: string; icon?: string }) {
    const state = entity ? this.hass.states[entity] : undefined;
    return icon || !state ? html`<ha-icon .icon=${icon || 'mdi:power-plug-outline'}></ha-icon>`
      : html`<ha-state-icon .hass=${this.hass} .stateObj=${state}></ha-state-icon>`;
  }
  /** Drop the empty space of unconfigured nodes, and all spare space in the compact layout or next to other columns. */
  private viewBox(solar: boolean, battery: boolean, tight: boolean) {
    const scale = this.diagramScale;
    const home = this.nodeRadius(true) + HOME_RING_EDGE;
    const solarTop = tight ? SOLAR_Y - this.nodeRadius() - (solarSources(this.config).length > 1 ? OUTLINE_RING_EDGE : 0) - 28 * scale : 0;
    const batteryBottom = tight ? BATTERY_Y + this.nodeRadius() + (this.config.battery_soc_entity ? OUTLINE_RING_EDGE : 0) + 42 * scale : DIAGRAM_HEIGHT;
    let top = solar ? solarTop : CENTER_Y - home - 12;
    let bottom = battery ? batteryBottom : CENTER_Y + home + 29 * scale;
    // Reserve the space by configured devices, so switching one on never moves the card.
    const consumers = this.config.show_top_consumers === false ? 0 : Math.min(TOP_CONSUMERS, this.config.consumers?.length ?? 0);
    if (consumers > 0) { const { r, y } = this.consumerPlace(0); top = Math.min(top, y - r - 28 * scale); }
    if (consumers > 1) { const { r, y } = this.consumerPlace(1); bottom = Math.max(bottom, y + r + 28 * scale); }
    if (separateMeter(this.config)) {
      const { r, y } = this.consumerPlace(1);
      bottom = Math.max(bottom, y + r + 28 * scale);
      if (isFlowConfigured(this.config.grid)) top = Math.min(top, CENTER_Y - this.nodeRadius() - 30 * scale);
    }
    return { top, height: bottom - top };
  }
  private node(x: number, y: number, icon: string, label: string, power: number | null, color: string, sub?: string, labelAbove = false, options: NodeOptions = {}) {
    const value = formatPower(power, this.l);
    const radius = this.nodeRadius(options.home);
    const outerRadius = radius + (options.home ? HOME_RING_EDGE : options.charge || options.plants ? OUTLINE_RING_EDGE : 0);
    // Down into the battery, or up out of it. As text, it stays centered together with the value.
    const arrow = options.batteryStatus === 'charging' ? '↓' : options.batteryStatus === 'discharging' ? '↑' : undefined;
    const iconSize = 24 * this.diagramScale;
    const labelY = labelAbove ? -(outerRadius + 12 * this.diagramScale) : outerRadius + 17 * this.diagramScale;
    return svg`<g transform=${`translate(${x},${y})`} class=${`flow-node ${options.home ? 'home-node' : ''} ${options.batteryStatus ? `battery-${options.batteryStatus}` : ''} ${options.batteryLevel ? `battery-soc-${options.batteryLevel}` : ''} ${options.charge || options.plants ? 'has-outline-ring' : ''} ${options.charge ? 'has-charge-ring' : ''} ${options.idle ? 'idle' : ''} ${options.entity ? 'interactive' : ''}`}
      role=${options.entity ? 'button' : nothing} tabindex=${options.entity ? '0' : nothing}
      aria-label=${`${label}: ${value}${sub ? `, ${sub}` : ''}${options.statusLabel ? `, ${options.statusLabel}` : ''}${options.statusDetail ? `, ${options.statusDetail}` : ''}${options.entity ? `. ${this.l.text('open_details')}` : ''}`}
      @click=${() => this.moreInfo(options.entity)} @keydown=${(e: KeyboardEvent) => {
        if (options.entity && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); this.moreInfo(options.entity); }
      }}>
      ${outerRadius > radius ? svg`<circle r=${outerRadius} class="backing"/>` : nothing}
      <circle r=${radius} class="node" stroke=${color}/>
      ${options.charge ? this.chargeRing(options.charge, radius + OUTLINE_RING_OFFSET) : nothing}
      ${options.plants ? this.plantRing(options.plants, radius + OUTLINE_RING_OFFSET) : nothing}
      ${options.home ? this.homeRing(options.ring ?? [], options.homePower ?? null, radius + HOME_RING_OFFSET) : nothing}
      <svg class="node-icon" data-icon=${icon} x=${-iconSize / 2} y=${(options.home ? -34 : -28) * this.diagramScale}
        width=${iconSize} height=${iconSize} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d=${nodeIconPath(icon)}/></svg>
      <text y=${10 * this.diagramScale} class=${`value ${power === null ? 'unavailable-value' : ''}`}>${arrow ? svg`<tspan class="battery-arrow">${arrow}</tspan><tspan dx=${2 * this.diagramScale}>${value}</tspan>` : value}</text>
      ${sub ? svg`<text y=${26 * this.diagramScale} class="sub">${sub}</text>` : nothing}
      <text x=${options.labelAside ? -12 * this.diagramScale : 0} y=${labelY} class=${`label ${options.labelAside ? 'aside' : ''}`}>${label}</text>
      ${options.statusLabel ? svg`<text y=${labelY + 17 * this.diagramScale} class="battery-status-label">${options.statusDetail ?? options.statusLabel}</text>` : nothing}
    </g>`;
  }
  render() {
    if (!this.hass || !this.config || !this.reading) return nothing;
    const c = this.config;
    const m = this.reading;
    const l = this.l;
    const compact = c.layout === 'compact';
    const solarPresent = isSolarConfigured(c);
    const gridPresent = isFlowConfigured(c.grid);
    const batteryPresent = isFlowConfigured(c.battery);
    if (!solarPresent && !gridPresent && !batteryPresent) return html`<ha-card><div class="empty">${l.text('empty')}</div></ha-card>`;
    const status = connectionStatus(this.hass.connected !== false, m.updating, m.home);
    const nodeNames = [solarPresent && l.text('solar'), gridPresent && l.text('grid'), batteryPresent && l.text('battery'), l.text('home'), m.meter && this.consumerName(m.meter)].filter(Boolean).join(', ');
    const statusBadge = html`<span class=${`live ${status === 'live' ? '' : 'not-live'}`}><i></i>${l.text(`status_${status}`)}</span>`;
    const updatingHint = m.home === null ? l.text('updating_waiting') : l.text('updating_held');
    const soc = stateOfCharge(this.hass, c.battery_soc_entity);
    const gridNet = m.grid ? m.grid.incoming - m.grid.outgoing : null;
    const batteryNet = m.battery ? m.battery.incoming - m.battery.outgoing : null;
    const battery = batteryAppearance(soc, batteryNet);
    const remaining = batteryRemaining(this.averageBatteryPower, soc, c.battery_capacity, c.battery_reserve);
    const batteryTime = remaining ? l.text(remaining.charging ? 'battery_full_in' : c.battery_reserve ? 'battery_reserve_in' : 'battery_empty_in', { time: formatDuration(remaining.hours) }) : undefined;
    const gridEntity = c.grid?.entity || (gridNet !== null && gridNet < 0 ? c.grid?.export_entity || c.grid?.import_entity : c.grid?.import_entity || c.grid?.export_entity);
    // A total sensor has the better history; otherwise open the plant that produces most.
    const solarEntity = c.solar_entity || m.plants.reduce<typeof m.plants[number] | undefined>((top, plant) => !top || (plant.power ?? 0) > (top.power ?? 0) ? plant : top, undefined)?.entity;
    const batteryEntity = c.battery?.entity || (batteryNet !== null && batteryNet < -1 ? c.battery?.export_entity || c.battery?.import_entity : c.battery?.import_entity || c.battery?.export_entity) || c.battery_soc_entity;
    const today = c.show_energy === false ? nothing : this.today();
    const plants = c.show_solar === false || !m.plants.length ? nothing : this.solarPlants();
    const separate = c.show_separate_meter === false || !m.meter ? nothing : this.separateMeter(m.meter);
    const meterRuns = (m.meter?.power ?? 0) > 1;
    const consumers = c.show_consumers === false ? nothing : html`<section class="consumers">
        <div class="section-title">${l.text('consumers')} <span>${l.count('device', m.consumers.length)}</span></div>
        ${repeat(m.consumers, device => device.entity, device => this.consumer(this.consumerName(device), device.power, m.home, { entity: device.entity, icon: device.icon, offline: device.unavailable, color: device.color }))}
        ${this.consumer(l.text('other'), m.other, m.home, { icon: 'mdi:dots-horizontal' })}
      </section>`;
    // Rough heights are enough to balance the columns, and unlike measured ones they never shift with live values.
    const energyTiles = allEnergyIds(energyMeters(c)).length ? energyToday(c, this.energyChanges).configured.length + 1 : 0;
    const plantHeight = m.plants.some(plant => plant.peak) ? 80 : 61;
    const sections = [
      { content: plants, height: 75 + Math.ceil(m.plants.length / 2) * plantHeight },
      { content: today, height: 125 + Math.ceil(energyTiles / 3) * 63 },
      { content: separate, height: 140 },
      { content: consumers, height: 75 + (m.consumers.length + 1) * 60 },
    ].filter(section => section.content !== nothing);
    const ranges = balanceColumns(sections.map(section => section.height), this.columnCount, c.show_sources === false ? 400 : 525);
    const columns = ranges.map(([from, to]) => sections.slice(from, to).map(section => section.content));
    const wide = columns.length > 1;
    const { top, height } = this.viewBox(solarPresent, batteryPresent, compact || wide);
    const consumerFlows = Object.entries(this.consumerFlows()) as [ConsumerFlowId, { line: Line; power: number }][];
    const homeColor = m.sources.reduce<SourceShare | undefined>((top, s) => s.power > (top?.power ?? 0) ? s : top, undefined)?.color ?? 'var(--ef-home)';
    return html`<ha-card class=${`${compact ? 'compact ' : ''}${wide ? `wide columns-${columns.length} ` : ''}motion-${c.animation === true ? 'on' : c.animation === false ? 'off' : 'auto'}`}>
      ${c.show_header !== false ? html`<header><div><span class="eyebrow">${l.text('power_flow')}</span><h2>${c.title || l.text('default_title')}</h2></div>${statusBadge}</header>`
        // Without a header, problems must still be visible.
        : status === 'live' ? nothing : html`<header class="status-only">${statusBadge}</header>`}
      <div class="columns"><div class="main"><div class="diagram-box"><svg class=${`diagram motion-${c.animation === true ? 'on' : c.animation === false ? 'off' : 'auto'}`} viewBox=${`0 ${top} 520 ${height}`} role="group" aria-label=${l.text('diagram_label', { nodes: nodeNames })}>
        <defs><radialGradient id="junction-halo"><stop offset="0" stop-color="currentColor" stop-opacity=".8"/><stop offset=".35" stop-color="currentColor" stop-opacity=".25"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs>
        ${solarPresent ? this.connection('solar-flow', m.solar, 'var(--ef-solar)') : nothing}
        ${gridPresent ? this.connection('grid-flow', gridNet, 'var(--ef-grid)') : nothing}
        ${batteryPresent ? this.connection('battery-flow', batteryNet, 'var(--ef-battery)') : nothing}
        ${this.connection('home-flow', m.home, homeColor, m.sources)}
        ${consumerFlows.map(([id, flow]) => this.connection(id, flow.power, id === 'meter-flow' ? 'var(--ef-grid)' : this.top[Number(id.at(-1))]?.color || 'var(--ef-consumers)', [], flow.line))}
        <circle cx="260" cy="250" r="13" class="junction-glow" fill="url(#junction-halo)" opacity="0" aria-hidden="true"/>
        <circle cx="260" cy="250" r="3.5" class="junction"/>
        ${solarPresent ? this.node(260, SOLAR_Y, solarIcon(this.hass, m.solar), l.text('solar'), m.solar, 'var(--ef-solar)', l.text(isIdle(m.solar) ? 'idle' : 'production'), true, { entity: solarEntity, idle: isIdle(m.solar), plants: m.plants.length > 1 ? m.plants : undefined }) : nothing}
        ${gridPresent ? this.node(100, CENTER_Y, 'mdi:transmission-tower', l.text('grid'), gridNet === null ? null : Math.abs(gridNet), 'var(--ef-grid)', l.text(gridNet === null ? 'unavailable' : isIdle(gridNet) ? meterRuns ? 'main_meter' : 'idle' : gridNet < 0 ? 'exporting' : 'importing'), Boolean(m.meter), { entity: gridEntity, idle: isIdle(gridNet) && !meterRuns }) : nothing}
        ${this.node(HOME_X, CENTER_Y, 'mdi:home-lightning-bolt-outline', l.text('home'), m.home, 'var(--ef-home)', l.text(m.updating ? 'status_updating' : 'calculated'), false, { home: true, ring: m.sources, homePower: m.home, labelAside: Boolean(this.top[1]) })}
        ${batteryPresent ? this.node(260, BATTERY_Y, battery.icon, l.text('battery'), batteryNet === null ? null : Math.abs(batteryNet), 'var(--ef-battery)', soc !== null ? l.percent(soc) : c.battery_soc_entity ? l.text('soc_missing') : undefined, false, { entity: batteryEntity, batteryStatus: battery.status, batteryLevel: batterySocBand(soc,c.battery_soc_low,c.battery_soc_high), statusLabel: l.text(battery.status), statusDetail: batteryTime, idle: isIdle(batteryNet), charge: c.battery_soc_entity ? { soc, charging: battery.status === 'charging' } : undefined }) : nothing}
      </svg>${repeat(this.top.flatMap((device, index) => device ? [{ device, index }] : []), ({ device, index }) => `${index} ${device.entity}`, ({ device, index }) => this.topConsumer(device, index, top, height))}${m.meter ? this.topConsumer(m.meter, 1, top, height, true) : nothing}</div>
      ${c.show_sources === false ? nothing : html`<section class="mix" aria-label=${l.text('sources_label')}>
        <div class="section-title">${l.text('sources_title')} <span>${l.text(m.updating ? 'status_updating' : 'sources_mix')}</span></div>
        <div class="mix-bar">${m.sources.map(s => html`<div style=${`width:${m.home ? s.power / m.home * 100 : 0}%;background:${s.color}`} title=${`${l.text(s.key)}: ${formatPower(s.power, l)}`}></div>`)}</div>
        <div class="legend">${m.sources.map(s => html`<span><i style=${`background:${s.color}`}></i>${l.text(s.key)} <b>${formatPower(s.power, l)}</b></span>`)}</div>
        ${m.updating ? html`<p class="hint" role="status">${updatingHint}</p>` : compact ? nothing : html`<p class="hint">${l.text('sources_hint')}</p>`}
      </section>`}${wide ? columns[0] : nothing}</div>
      ${(wide ? columns.slice(1) : columns).map(content => html`<div class="side">${content}</div>`)}</div>
      ${m.mismatch ? html`<p class="warning" role="status">${l.text('warning_mismatch')}</p>` : nothing}
      ${m.home === null && !m.updating ? html`<p class="warning" role="status">${l.text('warning_unavailable')}</p>` : nothing}
    </ha-card>`;
  }
  private kwh(value: number | null | undefined) {
    return typeof value === 'number' ? `${this.l.number(value, value < 100 ? 1 : 0)} kWh` : '—';
  }
  private solarPlants() {
    const l = this.l;
    const plants = this.reading!.plants;
    const withoutStatistics = plants.flatMap(({ energy }) => energy && energy in this.energyChanges && this.energyChanges[energy] === undefined ? [energy] : []);
    return html`<section class="plants">
      <div class="section-title">${l.text('solar_plants')} <span>${plants.some(plant => plant.energy) ? l.text('solar_plants_energy') : ''}</span></div>
      <div class="tiles" style=${`--tile-width:${tileWidth(plants.length)}`}>${plants.map((plant, index) => {
        const name = this.consumerName(plant);
        const load = plant.peak && plant.power !== null ? plant.power / (plant.peak * 1000) : null;
        const color = plantColor(index, plant.color);
        return html`<button type="button" class=${`tile interactive ${isIdle(plant.power) ? 'idle-tile' : ''} ${plant.power === null ? 'no-data' : ''}`} title=${name} @click=${() => this.moreInfo(plant.entity)}>
          <span class="tile-label"><i style=${`background:${color}`}></i><span class="plant-name">${name}</span></span>
          <span class="row"><strong>${formatPower(plant.power, l)}</strong>${plant.energy ? html`<small>${this.kwh(this.energyChanges[plant.energy])}</small>` : nothing}</span>
          ${load === null ? nothing : html`<span class="row load" role="img" aria-label=${l.text('solar_load', { percent: l.percent(load * 100) })} title=${l.text('solar_load', { percent: l.percent(load * 100) })}>
            <span class="track"><span style=${`transform:scaleX(${Math.min(1, load)});background:${color}`}></span></span><small>${l.percent(load * 100)}</small></span>`}
        </button>`;
      })}</div>
      ${withoutStatistics.length ? html`<p class="hint">${l.text('today_no_statistics', { sensors: withoutStatistics.join(', ') })}</p>` : nothing}
    </section>`;
  }
  private separateMeter(meter: NonNullable<ReturnType<typeof calculate>['meter']>) {
    const l = this.l;
    const { energy } = meter;
    return html`<section class="separate-meter">
      <div class="section-title">${l.text('separate_meter')} <span>${l.text('separate_meter_hint')}</span></div>
      <button class="consumer interactive" type="button" @click=${() => this.moreInfo(meter.entity)}>
        <span class="consumer-icon">${this.consumerIcon(meter)}</span>
        <span class="device"><span class="row"><span class="device-name">${this.consumerName(meter)}</span><strong>${formatPower(meter.power, l)}</strong></span>
          ${energy ? html`<span class="row"><small>${l.text('today')}</small><small>${this.kwh(this.energyChanges[energy])}</small></span>` : nothing}</span></button>
      ${energy && energy in this.energyChanges && this.energyChanges[energy] === undefined ? html`<p class="hint">${l.text('today_no_statistics', { sensors: energy })}</p>` : nothing}
    </section>`;
  }
  private today() {
    const meters = energyMeters(this.config);
    const ids = allEnergyIds(meters);
    if (!ids.length) return nothing;
    const l = this.l;
    const day = energyToday(this.config, this.energyChanges);
    const colors: Record<EnergyKey, string> = { solar: 'solar', grid_import: 'grid', grid_export: 'grid', battery_charge: 'battery', battery_discharge: 'battery' };
    const tile = (label: string, value: number | null, color: string, entity?: string) => {
      const contents = html`<span class="tile-label"><i style=${`background:var(--ef-${color})`}></i>${label}</span><strong>${this.kwh(value)}</strong>`;
      return entity && this.hass.states[entity] ? html`<button class="tile interactive" type="button" @click=${() => this.moreInfo(entity)}>${contents}</button>` : html`<div class="tile">${contents}</div>`;
    };
    const meter = (label: string, value: number, color: string) => html`<div class="meter" role="img" aria-label=${`${label}: ${l.percent(value * 100)}`}>
      <span class="row"><span>${label}</span><strong>${l.percent(value * 100)}</strong></span>
      <span class="track"><span style=${`transform:scaleX(${value});background:var(--ef-${color})`}></span></span></div>`;
    const withoutStatistics = ids.filter(id => id in this.energyChanges && this.energyChanges[id] === undefined);
    return html`<section class="today" aria-label=${l.text('today_label')}>
      <div class="section-title">${l.text('today')} <span>${l.text('today_hint')}</span></div>
      <div class="tiles" style=${`--tile-width:${tileWidth(day.configured.length + (day.missing.length ? 0 : 1))}`}>
        ${day.missing.length ? nothing : tile(l.text('today_home'), day.home, 'home')}
        ${day.configured.map(key => tile(l.text(`today_${key}`), day.values[key], colors[key], energyIds(meters, key)[0]))}
      </div>
      ${day.selfSufficiency === null && day.selfConsumption === null ? nothing : html`<div class="meters">
        ${day.selfSufficiency === null ? nothing : meter(l.text('self_sufficiency'), day.selfSufficiency, 'home')}
        ${day.selfConsumption === null ? nothing : meter(l.text('self_consumption'), day.selfConsumption, 'solar')}
      </div>`}
      ${day.missing.length ? html`<p class="hint">${l.text('today_missing', { fields: day.missing.map(key => l.text(`ed_energy_${key}`)).join(', ') })}</p>` : nothing}
      ${withoutStatistics.length ? html`<p class="hint">${l.text('today_no_statistics', { sensors: withoutStatistics.join(', ') })}</p>` : nothing}
    </section>`;
  }
  private consumer(name: string, power: number | null, home: number | null, options: { entity?: string; icon?: string; offline?: boolean; color?: string } = {}) {
    const share = power !== null && home !== null && home > 0 ? Math.max(0, power) / home * 100 : null;
    const contents = html`<span class="consumer-icon">${this.consumerIcon(options)}</span>
      <span class="device"><span class="row"><span class="device-name">${name}${options.offline ? html`<span class="offline-badge" title=${this.l.text('offline_hint')}>${this.l.text('offline')}</span>` : nothing}</span><strong>${formatPower(power, this.l)}</strong></span>
      <span class="row"><span class="track"><span style=${`transform:scaleX(${Math.min(100, share ?? 0) / 100})`}></span></span><small>${formatShare(power, home, this.l)}</small></span></span>`;
    return options.entity ? html`<button class="consumer interactive" style=${`--consumer-color:${options.color || 'var(--ef-consumers)'}`} type="button" @click=${() => this.moreInfo(options.entity)}>${contents}</button>`
      : html`<div class="consumer" style="--consumer-color:var(--ef-consumers)">${contents}</div>`;
  }
  static styles = css`
    :host { --ef-solar:#f6bd4f;--ef-grid:#a99af7;--ef-battery:#53d4bd;--ef-home:#68b7ff;--ef-consumers:#68b7ff;--ef-charging:#4ade80;--ef-discharging:#fb7185;display:block;-webkit-text-size-adjust:100%;text-size-adjust:100%; }
    ha-card { overflow:hidden;background:var(--ha-card-background,var(--card-background-color,#191c24));color:var(--primary-text-color,#eee);border-radius:24px; }
    header { display:flex;align-items:center;justify-content:space-between;padding:24px 24px 0; }
    .eyebrow { text-transform:uppercase;font-size:11px;letter-spacing:2px;color:var(--secondary-text-color); } h2 { margin:5px 0;font-size:22px;font-weight:600; }
    .live { font-size:12px;color:var(--secondary-text-color);display:flex;gap:7px;align-items:center; }.live i { width:6px;height:6px;background:var(--ef-battery);border-radius:50%; }
    .live.not-live i { background:var(--warning-color,#e7ac55); }
    .diagram-box { position:relative;margin:8px auto 20px;max-width:540px; }.diagram { width:100%;display:block;overflow:visible; }
    .top-consumer { box-sizing:border-box;position:absolute;transform:translate(-50%,-50%);aspect-ratio:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:0;border:1.5px solid var(--consumer-color);border-radius:50%;background:var(--ha-card-background,var(--card-background-color,#191c24));color:inherit;font:inherit;--mdc-icon-size:calc(20px * var(--ef-diagram-zoom,1));animation:appear .4s; }
    .top-consumer strong { font-size:calc(12.5px * var(--ef-diagram-zoom,1));line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap; }.top-consumer:focus-visible { outline:3px solid var(--primary-color,#68b7ff);outline-offset:2px; }
    .top-name { position:absolute;left:50%;transform:translateX(-50%);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;font-size:calc(13px * var(--ef-diagram-zoom,1));line-height:1.25;color:var(--secondary-text-color,#aaa); }.above .top-name { bottom:calc(100% + 6px); }.below .top-name { top:calc(100% + 5px); }
    @keyframes appear { from { opacity:0; } }
    .label.aside { text-anchor:end; }
    .node { fill:var(--ha-card-background,var(--card-background-color,#191c24));stroke-width:2; }
    .home-node .value { font-size:calc(20px * var(--ef-diagram-text-scale,1));font-weight:750; }.home-node .value.unavailable-value { font-size:calc(13px * var(--ef-diagram-text-scale,1)); }.home-node .node { stroke-width:1.5; }
    .backing { fill:var(--ha-card-background,var(--card-background-color,#191c24)); }
    .has-outline-ring .node { stroke-width:0; }
    .outline-ring-track,.charge-ring,.plant-ring { fill:none;stroke-width:6; }.idle .plant-ring { opacity:.4; }.battery-arrow { fill:var(--battery-state-color);font-size:1.15em; }
    .outline-ring-track { stroke:var(--divider-color,#444); }.charge-ring { stroke:var(--battery-level-color);stroke-linecap:round; }
    .charge-spark { display:none;fill:#fff;stroke:var(--battery-level-color);stroke-width:2; }.diagram[data-motion] .charge-spark { display:block; }
    .node,.node-icon,.flow-node text { transition:opacity .6s,stroke-opacity .6s; }
    .idle .node { stroke-opacity:.4; }.idle .node-icon,.idle .value,.idle .sub,.idle .label,.idle .battery-status-label { opacity:.5; }.idle.has-charge-ring .sub { opacity:1; }
    .home-ring-track,.home-ring-segment { fill:none;stroke-width:4; }.home-ring-track { stroke:var(--divider-color,#444); }
    .battery-charging { --battery-state-color:var(--ef-charging); }.battery-discharging { --battery-state-color:var(--ef-discharging); }
    .battery-charging .node,.battery-discharging .node { stroke:var(--battery-state-color);filter:drop-shadow(0 0 6px var(--battery-state-color)); }
    .battery-soc-low { --battery-level-color:var(--ef-battery_low,#ef5350); }
    .battery-soc-medium { --battery-level-color:var(--ef-battery_medium,#ffb300); }
    .battery-soc-high { --battery-level-color:var(--ef-battery_high,#43a047); }
    .battery-soc-low .node-icon,.battery-soc-medium .node-icon,.battery-soc-high .node-icon { color:var(--battery-level-color); }
    .battery-status-label { font-size:calc(12px * var(--ef-diagram-text-scale,1));fill:var(--battery-state-color,var(--secondary-text-color,#aaa)); }
    /* Glow from behind the ring, so it never tints the ring's empty part. */
    .has-charge-ring .node { filter:none; }.battery-charging .backing,.battery-discharging .backing { filter:drop-shadow(0 0 6px var(--battery-state-color)); }
    .interactive { cursor:pointer; }.flow-node:focus-visible { outline:none; }.flow-node:focus-visible .node { stroke-width:4;stroke:var(--primary-color,#68b7ff); }.has-outline-ring:focus-visible .backing { stroke-width:7;stroke:var(--primary-color,#68b7ff); }
    text { fill:var(--primary-text-color,#eee);text-anchor:middle;font-family:inherit; }.value { font-size:calc(15px * var(--ef-diagram-text-scale,1));font-weight:600;font-variant-numeric:tabular-nums; }.value.unavailable-value { font-size:calc(12px * var(--ef-diagram-text-scale,1)); }.sub { font-size:calc(12px * var(--ef-diagram-text-scale,1));fill:var(--secondary-text-color,#aaa); }.label { font-size:calc(13px * var(--ef-diagram-text-scale,1));fill:var(--secondary-text-color,#aaa); }
    .node-icon { fill:currentColor;pointer-events:none; }
    .energy-flow { pointer-events:none; }.wire { fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;opacity:.23;transition:stroke-width .5s,transform .5s; }.active .wire { opacity:.32; }.wire.stripe { stroke-linecap:butt; }
    .flow-static { fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round; }
    .flow-particles { display:none;fill:currentColor;filter:drop-shadow(0 0 1.5px currentColor); }
    /* One shadow color cannot match particles from several sources. */
    [data-flow="home-flow"] .flow-particles { filter:none; }
    .diagram[data-motion] .flow-particles { display:block; }.diagram[data-motion] .flow-static { display:none; }
    .junction { fill:var(--primary-text-color,#eee); }.junction-glow { pointer-events:none; }
    section { padding:0 24px 20px; }.section-title { display:flex;justify-content:space-between;gap:8px;font-size:14px;font-weight:600;margin-bottom:14px; }.section-title span { font-size:12px;font-weight:400;color:var(--secondary-text-color); }
    .mix-bar { height:8px;display:flex;overflow:hidden;border-radius:8px;background:var(--divider-color,#333); }.mix-bar div { transition:width .5s; }
    .legend { display:flex;flex-wrap:wrap;gap:12px;margin-top:12px;font-size:13px; }.legend span { display:flex;align-items:center;gap:5px; }.legend i { width:6px;height:6px;border-radius:50%; }.legend b { font-weight:500; }
    .hint { font-size:12px;color:var(--secondary-text-color);margin:10px 0 0;line-height:1.5; }.consumers { border-top:1px solid var(--divider-color,#333);padding-top:20px; }
    .consumer { box-sizing:border-box;width:100%;display:flex;gap:12px;align-items:center;margin:6px 0;padding:10px 0;min-height:54px;border:0;background:transparent;color:inherit;font:inherit;text-align:left; }
    button.consumer { border-radius:10px; }button.consumer:hover { background:var(--secondary-background-color,rgba(127,127,127,.08)); }button.consumer:focus-visible { outline:2px solid var(--primary-color,#68b7ff);outline-offset:4px; }
    .consumer-icon { display:flex;align-items:center;justify-content:center;flex:0 0 30px;height:30px;border-radius:9px;background:var(--secondary-background-color,rgba(127,127,127,.08));color:var(--secondary-text-color);--mdc-icon-size:21px; }
    .device { flex:1;min-width:0; }.row { display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:14px; }.device-name { display:flex;align-items:center;gap:7px;flex-wrap:wrap;overflow-wrap:anywhere;min-width:0; }
    .row strong { white-space:nowrap;font-size:16px;font-weight:650;font-variant-numeric:tabular-nums; }.row small { min-width:40px;white-space:nowrap;text-align:right;color:var(--secondary-text-color);font-size:12px;font-variant-numeric:tabular-nums; }
    .offline-badge { border:1px solid var(--divider-color,#555);border-radius:5px;padding:2px 5px;font-size:12px;line-height:1.2;color:var(--secondary-text-color);font-weight:400; }
    .track { flex:1;height:4px;border-radius:4px;background:var(--divider-color,#333);margin-top:6px;overflow:hidden; }.track span { display:block;width:100%;height:100%;background:var(--consumer-color,var(--ef-consumers));border-radius:4px;transform-origin:left center;transition:transform .4s cubic-bezier(.22,.61,.36,1); }
    .plants { border-top:1px solid var(--divider-color,#333);padding-top:20px; }.plants .tiles { grid-template-columns:repeat(auto-fit,minmax(max(128px,var(--tile-width)),1fr)); }
    .plants .row { gap:0 6px;align-items:baseline;flex-wrap:wrap; }.plants .row small { min-width:0; }.plants .load { align-items:center; }.plants .track { margin:0; }.plants .tile-label i { width:8px;height:8px; }
    .plant-name { overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }.idle-tile strong,.idle-tile .tile-label { opacity:.6; }.plants .no-data strong { font-size:13px;color:var(--warning-color,#e7ac55); }
    .separate-meter { border-top:1px solid var(--divider-color,#333);padding-top:20px; }.separate-meter .row small { min-width:0; }.idle-consumer { border-color:color-mix(in srgb,var(--consumer-color) 40%,transparent); }.idle-consumer > * { opacity:.5; }
    .today { border-top:1px solid var(--divider-color,#333);padding-top:20px; }
    .tiles { display:grid;grid-template-columns:repeat(auto-fit,minmax(max(100px,var(--tile-width)),1fr));gap:8px; }
    .tile { box-sizing:border-box;min-width:0;display:flex;flex-direction:column;gap:4px;padding:10px;border:0;border-radius:10px;background:var(--secondary-background-color,rgba(127,127,127,.08));color:inherit;font:inherit;text-align:left; }
    .tile-label { display:flex;align-items:center;gap:6px;font-size:12px;color:var(--secondary-text-color); }.tile-label i { flex:none;width:6px;height:6px;border-radius:50%; }
    .tile strong { font-size:15px;font-weight:650;font-variant-numeric:tabular-nums;white-space:nowrap; }button.tile:focus-visible { outline:2px solid var(--primary-color,#68b7ff);outline-offset:2px; }
    .meters { display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:14px 20px;margin-top:14px; }.meter .row { font-size:13px;gap:6px; }.meter .row strong { font-size:14px; }.meter .track { display:block; }
    .warning { margin:0;padding:0 24px 20px;font-size:12px;color:var(--warning-color,#e7ac55);line-height:1.5; }.empty { padding:24px;line-height:1.6; }
    .motion-off :is(.track span,.mix-bar div,.wire,.node,.node-icon,text) { transition:none; }.motion-off .top-consumer { animation:none; }
    @media (prefers-reduced-motion:reduce) { .motion-auto :is(.track span,.mix-bar div,.wire,.node,.node-icon,text) { transition:none; }.motion-auto .top-consumer { animation:none; } }
    header.status-only { justify-content:flex-end;padding-top:14px; }
    .compact header { padding:14px 16px 0; }.compact .eyebrow { display:none; }.compact h2 { margin:0;font-size:17px; }
    .compact .diagram-box { max-width:400px;margin:4px auto 10px; }
    .compact section { padding:0 16px 12px; }.compact .section-title { font-size:13px;margin-bottom:8px; }.compact .legend { margin-top:8px;gap:4px 12px; }
    .compact .consumers,.compact .today,.compact .plants,.compact .separate-meter { padding-top:12px; }.compact .tile { padding:7px 9px;gap:2px; }.compact .tile strong { font-size:14px; }.compact .meters { margin-top:10px; }.compact .consumer { min-height:38px;margin:0;padding:5px 0;gap:10px; }.compact .consumer-icon { flex-basis:26px;height:26px;--mdc-icon-size:18px; }
    .compact .row strong { font-size:14px; }.compact .track { height:3px;margin-top:3px; }.compact .warning { padding:0 16px 12px; }
    .wide .columns { display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,1fr);margin-bottom:12px; }.columns-3 .columns { grid-template-columns:minmax(0,1.2fr) repeat(2,minmax(0,1fr)); }.wide .side { border-left:1px solid var(--divider-color,#333); }
    .wide .main { display:flex;flex-direction:column; }.wide .diagram-box { width:calc(100% - 24px);max-width:680px;margin:auto; }.wide .mix { margin-top:16px; }
    .columns-3:not(.compact) .side section { padding-left:18px; }.columns-3:not(.compact) .side:not(:last-child) section { padding-right:18px; }
    .wide .side section:first-child { border-top:0;padding-top:12px; }.wide .main section { padding-bottom:12px; }
    @media (max-width:360px) { header { padding:18px 16px 0; } section,.warning { padding-left:16px;padding-right:16px; }.legend { gap:8px; } }
  `;
}
// A second copy (for example manual and HACS resources) must not break the first.
if (customElements.get('energy-flow-card')) console.warn('Energy Flow Card is loaded more than once. Remove the duplicate dashboard resource.');
else customElements.define('energy-flow-card', EnergyFlowCard);
const registry = window as unknown as { customCards: {type:string;name:string;description:string;preview:boolean}[] };
registry.customCards = registry.customCards || [];
if (!registry.customCards.some(card => card.type === 'energy-flow-card')) registry.customCards.push({ type:'energy-flow-card', name:'Energy Flow Card', description:'Animated live power flow with a detailed consumer breakdown.', preview:true });

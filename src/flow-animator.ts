import { FlowMotion, MAX_PARTICLES, SourcePicker, type SourceShare } from './motion';

export const FLOW_GEOMETRY = {
  'solar-flow': { x1:260,y1:172,x2:260,y2:250,hubAtEnd:true },
  'grid-flow': { x1:152,y1:250,x2:260,y2:250,hubAtEnd:true },
  'battery-flow': { x1:260,y1:328,x2:260,y2:250,hubAtEnd:true },
  'home-flow': { x1:260,y1:250,x2:349,y2:250,hubAtEnd:false },
} as const;
type FixedFlowId = keyof typeof FLOW_GEOMETRY;
export type ConsumerFlowId = 'consumer-0' | 'consumer-1' | 'meter-flow';
export type FlowId = FixedFlowId | ConsumerFlowId;
export interface Line { x1: number; y1: number; x2: number; y2: number; hubAtEnd?: boolean }
/** Lines from the home to its largest consumers and from the grid to a separate meter; their length follows the node sizes. */
export type ConsumerFlows = Partial<Record<ConsumerFlowId, { line: Line; power: number }>>;
interface Stream { line: Line; motion: FlowMotion; particles: SVGGElement[] }
const CHARGE_SECONDS = 2.8;

/** One frame loop per visible card. Lit renders sensor values, never animation frames. */
export class FlowAnimator {
  private streams = new Map<FlowId, Stream>();
  private root?: SVGSVGElement;
  private glow?: SVGCircleElement;
  private core?: SVGCircleElement;
  private frame?: number;
  private lastTime?: number;
  private connected = false;
  private visible = true;
  private media?: MediaQueryList;
  private observer?: IntersectionObserver;
  private mode?: boolean;
  private junction = 0;
  private picker = new SourcePicker();
  /** Source and last position of each particle on its way to the home. */
  private origins: { key?: string; t: number }[] = [];
  private spark?: SVGCircleElement;
  private charge = 0;
  private chargePhase = 0;

  connect() {
    if (this.connected) return;
    this.connected = true;
    this.media = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.media.addEventListener('change', this.runStateChanged);
    document.addEventListener('visibilitychange', this.pageVisibilityChanged);
    window.addEventListener('pageshow', this.pageVisibilityChanged);
    window.addEventListener('resize', this.pageVisibilityChanged);
    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.target === this.root)) return;
        // WebKit can deliver an initial intersection from before SVG layout.
        // Check its current geometry instead of suspending on that stale result.
        this.visible = this.rootIntersectsViewport();
        this.runStateChanged();
      });
    }
  }

  disconnect() {
    this.connected = false;
    this.cancelFrame();
    this.media?.removeEventListener('change', this.runStateChanged);
    document.removeEventListener('visibilitychange', this.pageVisibilityChanged);
    window.removeEventListener('pageshow', this.pageVisibilityChanged);
    window.removeEventListener('resize', this.pageVisibilityChanged);
    this.observer?.disconnect();
    this.observer = undefined;
    this.streams.clear();
    this.root = undefined;
    this.glow = this.core = this.spark = undefined;
    this.origins = [];
    this.visible = true;
    this.junction = 0;
  }

  sync(root: SVGSVGElement | null, powers: Record<FixedFlowId, number | null>, maxPower: number | undefined, mode: boolean | undefined, sources: SourceShare[] = [], stateOfCharge: number | null = null, consumers: ConsumerFlows = {}) {
    const previousRoot = this.root;
    this.root = root ?? undefined;
    if (previousRoot !== this.root) {
      if (previousRoot) this.observer?.unobserve(previousRoot);
      this.visible = this.rootIntersectsViewport();
      if (this.root) this.observer?.observe(this.root);
    }
    this.mode = mode;
    this.glow = root?.querySelector<SVGCircleElement>('.junction-glow') ?? undefined;
    this.core = root?.querySelector<SVGCircleElement>('.junction') ?? undefined;
    const flows: [FlowId, Line | undefined, number | null][] = [
      ...(Object.keys(FLOW_GEOMETRY) as FixedFlowId[]).map(id => [id, FLOW_GEOMETRY[id], powers[id]] as [FlowId, Line, number | null]),
      ...(['consumer-0', 'consumer-1', 'meter-flow'] as const).map(id => [id, consumers[id]?.line, consumers[id]?.power ?? null] as [FlowId, Line | undefined, number | null]),
    ];
    for (const [index, [id, line, power]] of flows.entries()) {
      const group = root?.querySelector(`[data-flow="${id}"]`);
      if (!group || !line) { this.streams.delete(id); continue; }
      let stream = this.streams.get(id);
      if (!stream) {
        stream = { line, motion: new FlowMotion(1, index * .137), particles: [] };
        this.streams.set(id, stream);
      }
      stream.line = line;
      stream.motion.length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
      stream.particles = Array.from(group.querySelectorAll<SVGGElement>('.flow-particle'));
      stream.motion.setTarget(power, maxPower);
    }
    this.picker.setSources(sources);
    this.spark = root?.querySelector<SVGCircleElement>('.charge-spark') ?? undefined;
    this.charge = stateOfCharge ?? 0;
    this.runStateChanged();
  }

  /** A particle keeps the color of its source until it reaches the home. */
  private colorHomeParticle(index: number, t: number, element: SVGGElement) {
    const origin = this.origins[index] ??= { t };
    if (t < origin.t || !this.picker.has(origin.key)) origin.key = this.picker.next();
    origin.t = t;
    const color = this.picker.color(origin.key) ?? '';
    if (element.dataset.source !== (origin.key ?? '')) {
      element.dataset.source = origin.key ?? '';
      element.style.fill = color;
    }
  }

  private get motionAllowed() { return this.mode === true || (this.mode !== false && !this.media?.matches); }
  private rootIntersectsViewport() {
    const rect = this.root?.getBoundingClientRect();
    return Boolean(rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth);
  }
  private pageVisibilityChanged = () => {
    if (!document.hidden) this.visible = this.rootIntersectsViewport();
    this.runStateChanged();
  };
  private cancelFrame() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = this.lastTime = undefined;
  }
  private runStateChanged = () => {
    this.root?.toggleAttribute('data-motion', this.motionAllowed);
    const hasMotion = [...this.streams.values()].some(s => s.motion.moving);
    if (!hasMotion) {
      this.junction = 0;
      this.glow?.setAttribute('opacity', '0');
      this.core?.setAttribute('opacity', '.5');
    }
    const active = this.connected && this.visible && !document.hidden && this.motionAllowed && this.root && hasMotion;
    if (!active) {
      this.cancelFrame();
      if (!this.motionAllowed) this.glow?.setAttribute('opacity', '0');
      return;
    }
    if (this.frame === undefined) this.frame = requestAnimationFrame(this.tick);
  };

  private tick = (time: number) => {
    this.frame = undefined;
    const dt = this.lastTime === undefined ? 1 / 60 : Math.min(.064, (time - this.lastTime) / 1000);
    this.lastTime = time;
    let presence = 0;
    let arrival = 0;
    for (const [id, stream] of this.streams) {
      const g = stream.line;
      const motion = stream.motion;
      if (!motion.moving) continue;
      motion.step(dt);
      if (g.hubAtEnd !== undefined) presence = Math.max(presence, motion.visibility * motion.brightness);
      const angle = Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180 / Math.PI + (motion.direction < 0 ? 180 : 0);
      for (let i = 0; i < MAX_PARTICLES; i++) {
        const particle = motion.particle(i);
        const element = stream.particles[i];
        if (!element) continue;
        element.setAttribute('transform', `translate(${g.x1 + (g.x2 - g.x1) * particle.t},${g.y1 + (g.y2 - g.y1) * particle.t}) rotate(${angle})`);
        element.setAttribute('opacity', particle.opacity.toFixed(3));
        if (id === 'home-flow') this.colorHomeParticle(i, particle.t, element);
        if (g.hubAtEnd === undefined) continue;
        const distanceToHub = g.hubAtEnd ? 1 - particle.t : particle.t;
        arrival = Math.max(arrival, Math.max(0, 1 - distanceToHub / .2) * particle.opacity);
      }
    }
    if (this.spark) {
      this.chargePhase = (this.chargePhase + dt / CHARGE_SECONDS) % 1;
      const t = this.chargePhase;
      this.spark.setAttribute('transform', `rotate(${(t * this.charge * 3.6).toFixed(2)})`);
      this.spark.setAttribute('opacity', Math.max(0, Math.min(1, t / .15, (1 - t) / .15)).toFixed(3));
    }
    this.junction += (arrival - this.junction) * (1 - Math.exp(-dt / .2));
    this.glow?.setAttribute('r', String(13 + presence * 3 + this.junction * 2));
    this.glow?.setAttribute('opacity', String(presence * .38 + this.junction * .24));
    this.core?.setAttribute('opacity', String(.5 + presence * .2 + this.junction * .3));
    this.runStateChanged();
  };
}

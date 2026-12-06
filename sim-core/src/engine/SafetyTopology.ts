/** 五防危险可达性：复用原图/电源锚点，保留全部可达源；未知导通不折叠为断开。 */
import type { GlobalState, TopologyConfig, SourceDefinition } from '../types';
import type { FivePreventionConfig, SafetyBoundaryControl, SafetyRegionView, SafetySourcePath, SafetyTopologyView, VoltageCondition } from '../types/FivePrevention';
import { validateSourceDefinitions } from '../config/sourceDefinitions';

type Conductance = 'OPEN' | 'CLOSED' | 'UNKNOWN';
interface GraphEdge { id: string; from: string; to: string; control?: SafetyBoundaryControl; unknown?: boolean; directed?: boolean }
interface Traversal { node: string; uncertain: boolean; nodes: string[]; edges: string[]; controls: string[] }
const nodeKey = (id: string) => `node:${id}`;
const terminalKey = (id: string) => `terminal:${id}`;

export class SafetyTopology {
  private readonly sources: SourceDefinition[];
  private topologyPlan?: { fingerprint:string; graph:ReturnType<SafetyTopology['graph']>; potentialDependencies:ReturnType<SafetyTopology['potentialDependencies']> };
  constructor(private readonly topology: TopologyConfig, private readonly definition: FivePreventionConfig) {
    this.sources = validateSourceDefinitions(topology);
  }
  private sourceCondition(source: SourceDefinition, state: GlobalState): VoltageCondition {
    const availability = source.availability;
    if (availability.kind === 'always') return 'LIVE';
    if (availability.kind === 'utility') {
      const value = state.sources?.[availability.field];
      return value === true ? 'LIVE' : value === false ? 'DEAD' : 'UNKNOWN';
    }
    const gen = state.gen;
    if (!gen || typeof gen.running !== 'boolean' || typeof gen.ready !== 'boolean' || (gen.ready && !gen.running)) return 'UNKNOWN';
    return gen.running && gen.ready ? 'LIVE' : 'DEAD';
  }
  private conductance(control: SafetyBoundaryControl | undefined, state: GlobalState): Conductance {
    if (!control) return 'CLOSED';
    if (control.kind === 'breaker') {
      const breaker = state.breakers?.[control.id];
      if (!breaker) return 'UNKNOWN';
      if (breaker.contact === 'OPEN') return 'OPEN';
      if (breaker.contact !== 'CLOSED') return 'UNKNOWN';
      return breaker.pos === 'CONNECTED' ? 'CLOSED' : ['TEST', 'DISCONNECTED'].includes(breaker.pos) ? 'OPEN' : 'UNKNOWN';
    }
    if (control.kind === 'switch_fixed_rotary') {
      const value = state.switches?.[control.id]?.contact;
      return value === 'CLOSED' ? 'CLOSED' : value === 'OPEN' ? 'OPEN' : 'UNKNOWN';
    }
    if (control.kind === 'safety_isolation') {
      const value = state.safety?.enabled ? state.safety.isolationDevices[control.id]?.position : undefined;
      return value === 'CLOSED' ? 'CLOSED' : value === 'OPEN' ? 'OPEN' : 'UNKNOWN';
    }
    if (control.kind !== 'ats') return 'UNKNOWN';
    const ats = state.ats?.[control.id];
    if (!ats || !control.channel) return 'UNKNOWN';
    const contact = ats.contacts?.[control.channel];
    if (contact === 'OPEN') return 'OPEN';
    if (contact !== 'CLOSED') return 'UNKNOWN';
    // 选择源与实际触点矛盾也是未知，不能把可能的实触点连接抹掉。
    if (control.channel === 'NORMAL_CONTACT' && ats.selectedSource !== 'NORMAL') return 'UNKNOWN';
    if (control.channel === 'EMERG_CONTACT' && ats.selectedSource !== 'EMERGENCY') return 'UNKNOWN';
    return 'CLOSED';
  }
  private graph(): { edges: GraphEdge[]; unknownNodes: Set<string>; knownNodes: Set<string> } {
    const knownNodes = new Set([...this.topology.nodes.map(node => node.id), ...(this.definition.virtualNodes ?? []).map(node => node.id)]);
    const unknownNodes = new Set<string>();
    const edges: GraphEdge[] = this.topology.edges.map(edge => {
      if (!knownNodes.has(edge.from)) unknownNodes.add(nodeKey(edge.from));
      if (!knownNodes.has(edge.to)) unknownNodes.add(nodeKey(edge.to));
      return { id: edge.id, from: nodeKey(edge.from), to: nodeKey(edge.to), control: edge.control as SafetyBoundaryControl };
    });
    for (const terminal of this.definition.terminals) {
      if (!terminal.nodeId || !knownNodes.has(terminal.nodeId)) { unknownNodes.add(terminalKey(terminal.id)); continue; }
      edges.push({ id: `terminal-map:${terminal.id}`, from: terminalKey(terminal.id), to: nodeKey(terminal.nodeId) });
    }
    for (const edge of this.definition.couplingEdges) edges.push({ id: edge.id, from: terminalKey(edge.fromTerminalId), to: terminalKey(edge.toTerminalId),
      control: edge.control, unknown: edge.kind === 'UNKNOWN', directed: edge.direction === 'FORWARD' });
    return { edges, unknownNodes, knownNodes };
  }
  /** 潜在依赖使用无向块割树：保留被断开的边界，又排除不通向电源/目标的照明叶支路。 */
  private potentialDependencies(edges: GraphEdge[]): (targets: string[]) => { controls: string[]; sources: string[] } {
    const adjacency = new Map<string, Array<{ index: number; next: string }>>();
    edges.forEach((edge, index) => {
      for (const [from, next] of [[edge.from, edge.to], [edge.to, edge.from]]) {
        const values = adjacency.get(from) ?? []; values.push({ index, next }); adjacency.set(from, values);
      }
    });
    let counter = 0;
    const discovered = new Map<string, number>(), low = new Map<string, number>(), stack: number[] = [], blocks: number[][] = [];
    const visit = (node: string, parentEdge = -1) => {
      discovered.set(node, ++counter); low.set(node, counter);
      for (const step of adjacency.get(node) ?? []) {
        if (step.index === parentEdge) continue;
        if (!discovered.has(step.next)) {
          stack.push(step.index); visit(step.next, step.index);
          low.set(node, Math.min(low.get(node)!, low.get(step.next)!));
          if (low.get(step.next)! >= discovered.get(node)!) {
            const block: number[] = []; let edge: number;
            do { edge = stack.pop()!; block.push(edge); } while (edge !== step.index);
            blocks.push(block);
          }
        } else if (discovered.get(step.next)! < discovered.get(node)!) {
          stack.push(step.index); low.set(node, Math.min(low.get(node)!, discovered.get(step.next)!));
        }
      }
    };
    for (const node of adjacency.keys()) if (!discovered.has(node)) visit(node);
    const tree = new Map<string, string[]>();
    const connect = (from: string, to: string) => { const values = tree.get(from) ?? []; values.push(to); tree.set(from, values); };
    blocks.forEach((block, index) => {
      const name = `block:${index}`;
      const nodes = new Set(block.flatMap(edge => [edges[edge].from, edges[edge].to]));
      for (const node of nodes) { connect(name, node); connect(node, name); }
    });
    return targets => {
      const controls = new Set<string>(), sources = new Set<string>();
      for (const source of this.sources) for (const target of targets) {
        const start = nodeKey(source.nodeId), parents = new Map<string, string | null>([[start, null]]), queue = [start];
        for (let cursor = 0; cursor < queue.length && !parents.has(target); cursor++) for (const next of tree.get(queue[cursor]) ?? []) if (!parents.has(next)) { parents.set(next, queue[cursor]); queue.push(next); }
        if (!parents.has(target)) continue;
        sources.add(source.id);
        for (let cursor: string | null = target; cursor !== null; cursor = parents.get(cursor) ?? null) if (cursor.startsWith('block:')) {
          for (const index of blocks[Number(cursor.slice(6))]) if (edges[index].control) controls.add(edges[index].control!.id);
        }
      }
      return { controls: [...controls], sources: [...sources] };
    };
  }
  /** Only configuration-derived graph structure is reused; callers may mutate configuration. */
  private configuredPlan() {
    // Include the captured source array as well: replacing topology.sources does
    // not replace the constructor's validated source anchors in the old API.
    const fingerprint=JSON.stringify([this.topology,this.definition,this.sources]);
    if(this.topologyPlan?.fingerprint===fingerprint)return this.topologyPlan;
    const graph=this.graph(),resolve=this.potentialDependencies(graph.edges);
    const dependencies=new Map<string,ReturnType<typeof resolve>>();
    const potentialDependencies=(targets:string[])=>{
      const key=JSON.stringify(targets);
      let result=dependencies.get(key);
      if(!result){result=resolve(targets);dependencies.set(key,result);}
      // project sorts source IDs, and callers own all returned projection arrays.
      return {controls:[...result.controls],sources:[...result.sources]};
    };
    this.topologyPlan={fingerprint,graph,potentialDependencies};
    return this.topologyPlan;
  }
  project(state: GlobalState): SafetyTopologyView {
    const { graph:{ edges, unknownNodes }, potentialDependencies } = this.configuredPlan();
    const outgoing = new Map<string, Array<{ edge: GraphEdge; next: string; state: Conductance }>>();
    const add = (from: string, next: string, edge: GraphEdge, condition: Conductance) => {
      const entries = outgoing.get(from) ?? []; entries.push({ edge, next, state: condition }); outgoing.set(from, entries);
    };
    for (const edge of edges) {
      const condition = edge.unknown ? 'UNKNOWN' : this.conductance(edge.control, state);
      add(edge.from, edge.to, edge, condition);
      if (!edge.directed) add(edge.to, edge.from, edge, condition);
    }
    const reachability = new Map<string, Array<{ path: SafetySourcePath; controls: string[] }>>();
    for (const source of this.sources) {
      const condition = this.sourceCondition(source, state);
      if (condition === 'DEAD') continue;
      const pending: Traversal[] = [{ node: nodeKey(source.nodeId), uncertain: condition === 'UNKNOWN', nodes: [source.nodeId], edges: [], controls: [] }];
      const visited = new Set<string>();
      for (let cursor = 0; cursor < pending.length; cursor++) {
        const item = pending[cursor], identity = `${item.uncertain}:${item.node}`;
        if (visited.has(identity)) continue; visited.add(identity);
        const list = reachability.get(item.node) ?? [];
        list.push({ path: { sourceId: source.id, sourceNodeId: source.nodeId, certainty: item.uncertain ? 'POSSIBLE' : 'CONFIRMED', nodeIds: item.nodes, edgeIds: item.edges }, controls: item.controls });
        reachability.set(item.node, list);
        for (const step of outgoing.get(item.node) ?? []) if (step.state !== 'OPEN') pending.push({ node: step.next,
          uncertain: item.uncertain || step.state === 'UNKNOWN', nodes: [...item.nodes, step.next.slice(step.next.indexOf(':') + 1)], edges: [...item.edges, step.edge.id],
          controls: step.edge.control ? [...item.controls, step.edge.control.id] : item.controls });
      }
    }
    // 未建模端点只沿可能导通的边传播；明确断开边会截断未知，不污染其他区域。
    const unknownReach = new Set(unknownNodes), pendingUnknown = [...unknownNodes];
    for (let cursor = 0; cursor < pendingUnknown.length; cursor++) for (const step of outgoing.get(pendingUnknown[cursor]) ?? []) {
      if (step.state !== 'OPEN' && !unknownReach.has(step.next)) { unknownReach.add(step.next); pendingUnknown.push(step.next); }
    }
    const regions: Record<string, SafetyRegionView> = {};
    for (const region of this.definition.regions) {
      const terminalVoltages: Record<string, VoltageCondition> = {}, paths = new Map<string, SafetySourcePath>();
      const potential = potentialDependencies(region.terminalIds.map(terminalKey));
      const dependencies = new Set([...region.isolationDeviceIds, ...(region.dependencyDeviceIds ?? []), ...potential.controls]);
      const uncertainBoundaries = new Set<string>();
      for (const id of region.terminalIds) {
        const terminal = this.definition.terminals.find(item => item.id === id);
        if (!terminal) { terminalVoltages[id] = 'UNKNOWN'; uncertainBoundaries.add(`terminal:${id}`); continue; }
        const reachable = reachability.get(terminalKey(id)) ?? [];
        for (const entry of reachable) {
          const previous = paths.get(entry.path.sourceId);
          if (!previous || (previous.certainty === 'POSSIBLE' && entry.path.certainty === 'CONFIRMED')) paths.set(entry.path.sourceId, entry.path);
          for (const control of entry.controls) dependencies.add(control);
          if (entry.path.certainty === 'POSSIBLE') for (const edgeId of entry.path.edgeIds) {
            const edge = edges.find(candidate => candidate.id === edgeId);
            if (edge && (edge.unknown || this.conductance(edge.control, state) === 'UNKNOWN')) uncertainBoundaries.add(edge.control?.id ?? edge.id);
          }
        }
        const live = reachable.some(entry => entry.path.certainty === 'CONFIRMED');
        const unknown = reachable.some(entry => entry.path.certainty === 'POSSIBLE') || unknownReach.has(terminalKey(id));
        terminalVoltages[id] = live ? 'LIVE' : unknown ? 'UNKNOWN' : 'DEAD';
        if (unknownReach.has(terminalKey(id))) uncertainBoundaries.add(`unmodelled-boundary:${id}`);
      }
      const values = Object.values(terminalVoltages);
      const voltage: VoltageCondition = values.includes('LIVE') ? 'LIVE' : !values.length || values.includes('UNKNOWN') ? 'UNKNOWN' : 'DEAD';
      const groundedBy: string[] = [], unknownGroundingIds: string[] = [];
      if (state.safety?.enabled) {
        for (const ground of this.definition.earthingDevices.filter(device => device.regionIds.includes(region.id))) {
          const position = state.safety.earthingDevices[ground.id]?.position;
          if (position !== 'OPEN') { groundedBy.push(ground.id); if (position !== 'CLOSED') unknownGroundingIds.push(ground.id); }
        }
        for (const definition of this.definition.portableEarths) {
          const kit = state.safety.portableEarths[definition.id];
          const couldBelong = definition.earthingPointIds.some(id => this.definition.earthingPoints.some(point => point.id === id && point.regionId === region.id));
          const connected = !!kit && Object.values(kit.conductors ?? {}).some(connection => connection?.state === 'CONNECTED' && connection.regionId === region.id);
          const unknown = couldBelong && (!kit || definition.phases.some(phase => !kit.conductors?.[phase] || kit.conductors[phase]?.state === 'UNKNOWN'));
          if (connected || unknown) groundedBy.push(definition.id);
          if (unknown) unknownGroundingIds.push(definition.id);
        }
      }
      regions[region.id] = { regionId: region.id, voltage, terminalVoltages, reachableSources: [...paths.values()].sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0),
        uncertainBoundaries: [...uncertainBoundaries].sort(), dependencyDeviceIds: [...dependencies].sort(), dependencySourceIds: potential.sources.sort(), groundedBy, unknownGroundingIds, dangerousOverlap: groundedBy.length > 0 && voltage !== 'DEAD' };
    }
    return { regions, configVersion: this.definition.version, model: 'TEACHING_REACHABILITY', limitations: ['只表示显式配置图上的危险可达性，不计算短路电流；残余储能、感应与现场未知边界未被模型证明消除，不能替代现场验电。'] };
  }
}
export default SafetyTopology;

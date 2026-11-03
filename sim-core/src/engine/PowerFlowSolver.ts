/**
 * PowerFlowSolver - Calculates energized state of all nodes based on topology and device states
 * Uses BFS traversal from SOURCE nodes to determine power flow paths
 */

import {
  TopologyConfig,
  TopologyEdge,
  GlobalState,
  NodeState,
  PowerFlowResult,
  ConflictInfo,
  SourceType,
  BreakerState,
  ATSState
} from '../types';

interface TraversalContext {
  nodeId: string;
  source: SourceType;
  path: string[];
}

export class PowerFlowSolver {
  private topology: TopologyConfig;
  private nodeMap: Map<string, { type: string; label: string }>;
  private edgesByFromNode: Map<string, TopologyEdge[]>;
  private edgesByToNode: Map<string, TopologyEdge[]>;

  constructor(topology: TopologyConfig) {
    this.topology = topology;
    this.nodeMap = new Map();
    this.edgesByFromNode = new Map();
    this.edgesByToNode = new Map();

    // Index nodes
    for (const node of topology.nodes) {
      this.nodeMap.set(node.id, { type: node.type, label: node.label });
    }

    // Index edges by from/to nodes
    for (const edge of topology.edges) {
      if (!this.edgesByFromNode.has(edge.from)) {
        this.edgesByFromNode.set(edge.from, []);
      }
      this.edgesByFromNode.get(edge.from)!.push(edge);

      if (!this.edgesByToNode.has(edge.to)) {
        this.edgesByToNode.set(edge.to, []);
      }
      this.edgesByToNode.get(edge.to)!.push(edge);
    }
  }

  /**
   * Check if an edge is passable based on device state
   */
  private isEdgePassable(edge: TopologyEdge, state: GlobalState): boolean {
    const { control } = edge;

    switch (control.kind) {
      case 'breaker': {
        const breaker = state.breakers[control.id];
        if (!breaker) return false;
        return breaker.contact === 'CLOSED' && breaker.pos === 'CONNECTED';
      }

      case 'switch_fixed_rotary': {
        const sw = state.switches[control.id];
        if (!sw) return false;
        return sw.contact === 'CLOSED';
      }

      case 'ats': {
        const ats = state.ats[control.id];
        if (!ats) return false;

        // Check specific ATS channel
        switch (control.channel) {
          case 'NORMAL_CONTACT':
            return ats.selectedSource === 'NORMAL' && ats.contacts.NORMAL_CONTACT === 'CLOSED';
          case 'EMERG_CONTACT':
            return ats.selectedSource === 'EMERGENCY' && ats.contacts.EMERG_CONTACT === 'CLOSED';
          case 'OUTPUT_ISOLATOR':
            return ats.contacts.OUTPUT_ISOLATOR === 'CLOSED';
          default:
            return false;
        }
      }

      default:
        return false;
    }
  }

  /**
   * Determine source type from source node ID
   */
  private getSourceTypeFromNodeId(nodeId: string, ats?: ATSState): SourceType {
    switch (nodeId) {
      case 'SRC_T1': return SourceType.T1;
      case 'SRC_T2': return SourceType.T2;
      case 'SRC_T3': return SourceType.T3;
      case 'SRC_T4': return SourceType.T4;
      case 'GEN_BUS': return SourceType.GEN;
      default: return SourceType.NONE;
    }
  }

  /**
   * Check if a source is active based on state
   * 市电分组（依据设计资料与场景定义的交叉供电）：
   *   市电I(A) → T1(BUS1) + T3(BUS3)；市电II(B) → T2(BUS2) + T4(BUS4)
   * 求解器、失电事件、场景目标与 3D 供电线路绘制共用此归属关系。
   */
  private isSourceActive(sourceId: string, state: GlobalState): boolean {
    switch (sourceId) {
      case 'SRC_T1':
        return state.sources.utilityA_ok;
      case 'SRC_T2':
        return state.sources.utilityB_ok;
      case 'SRC_T3':
        return state.sources.utilityA_ok;
      case 'SRC_T4':
        return state.sources.utilityB_ok;
      case 'GEN_BUS':
        return state.gen.ready && state.gen.running;
      default:
        return false;
    }
  }

  /**
   * Solve power flow using BFS from all active sources
   */
  solve(state: GlobalState): PowerFlowResult {
    const nodeStates = new Map<string, NodeState>();
    const paths = new Map<string, string[]>();
    const nodeReachableSources = new Map<string, Set<SourceType>>();
    const nodePaths = new Map<string, Map<SourceType, string[]>>();

    // Initialize all nodes as not energized
    for (const node of this.topology.nodes) {
      nodeStates.set(node.id, {
        id: node.id,
        energized: false,
        source: SourceType.NONE,
        conflict: false
      });
      nodeReachableSources.set(node.id, new Set());
      nodePaths.set(node.id, new Map());
    }

    // Find all active SOURCE nodes
    const activeSourceNodes: { nodeId: string; sourceType: SourceType }[] = [];
    for (const node of this.topology.nodes) {
      if (node.type === 'SOURCE' && this.isSourceActive(node.id, state)) {
        const sourceType = this.getSourceTypeFromNodeId(node.id);
        activeSourceNodes.push({ nodeId: node.id, sourceType });

        // Mark source node itself as energized
        const nodeState = nodeStates.get(node.id)!;
        nodeState.energized = true;
        nodeState.source = sourceType;
        nodeReachableSources.get(node.id)!.add(sourceType);
        nodePaths.get(node.id)!.set(sourceType, []);
      }
    }

    // BFS from each active source
    for (const { nodeId: startNode, sourceType } of activeSourceNodes) {
      const queue: TraversalContext[] = [{ nodeId: startNode, source: sourceType, path: [] }];
      const visited = new Set<string>();
      visited.add(startNode);

      while (queue.length > 0) {
        const current = queue.shift()!;

        // Get all edges from current node (bidirectional traversal)
        const outgoingEdges = this.edgesByFromNode.get(current.nodeId) || [];
        const incomingEdges = this.edgesByToNode.get(current.nodeId) || [];

        // Combine edges for bidirectional traversal
        const allEdges: { edge: TopologyEdge; targetNode: string }[] = [
          ...outgoingEdges.map(e => ({ edge: e, targetNode: e.to })),
          ...incomingEdges.map(e => ({ edge: e, targetNode: e.from }))
        ];

        for (const { edge, targetNode } of allEdges) {
          // Skip if already visited from this source
          const visitKey = `${targetNode}-${sourceType}`;
          if (visited.has(visitKey)) continue;

          // Check if edge is passable
          if (!this.isEdgePassable(edge, state)) continue;

          visited.add(visitKey);

          // Update node state
          const nodeState = nodeStates.get(targetNode);
          if (nodeState) {
            const newPath = [...current.path, edge.id];

            // Track this source reaching this node
            nodeReachableSources.get(targetNode)!.add(sourceType);
            nodePaths.get(targetNode)!.set(sourceType, newPath);

            // If first source to reach this node, set it as the source
            if (!nodeState.energized) {
              nodeState.energized = true;
              nodeState.source = sourceType;
              nodeState.activePath = newPath;
            }

            // Continue traversal
            queue.push({
              nodeId: targetNode,
              source: sourceType,
              path: newPath
            });
          }
        }
      }
    }

    // Detect conflicts (multiple sources reaching same node)
    const conflicts: ConflictInfo[] = [];
    for (const [nodeId, sources] of nodeReachableSources) {
      if (sources.size > 1) {
        const nodeState = nodeStates.get(nodeId)!;
        nodeState.conflict = true;

        conflicts.push({
          nodeId,
          sources: Array.from(sources)
        });
      }
    }

    // Set paths for each node (use first source's path)
    for (const [nodeId, sourcePaths] of nodePaths) {
      if (sourcePaths.size > 0) {
        const firstPath = sourcePaths.values().next().value;
        if (firstPath) {
          paths.set(nodeId, firstPath);
        }
      }
    }

    return {
      nodes: nodeStates,
      paths,
      conflicts
    };
  }

  /**
   * Update global state with power flow results
   */
  updateStateWithPowerFlow(state: GlobalState, result: PowerFlowResult): GlobalState {
    const newState = JSON.parse(JSON.stringify(state)) as GlobalState;

    for (const [nodeId, nodeState] of result.nodes) {
      newState.nodes[nodeId] = nodeState;
    }

    return newState;
  }

  /**
   * Calculate energized diff between two states
   */
  calculateDiff(oldState: GlobalState, newState: GlobalState): {
    nodeId: string;
    from: { energized: boolean; source: SourceType };
    to: { energized: boolean; source: SourceType };
  }[] {
    const changes: {
      nodeId: string;
      from: { energized: boolean; source: SourceType };
      to: { energized: boolean; source: SourceType };
    }[] = [];

    for (const nodeId of Object.keys(newState.nodes)) {
      const oldNode = oldState.nodes[nodeId];
      const newNode = newState.nodes[nodeId];

      if (!oldNode || !newNode) continue;

      if (oldNode.energized !== newNode.energized || oldNode.source !== newNode.source) {
        changes.push({
          nodeId,
          from: { energized: oldNode.energized, source: oldNode.source },
          to: { energized: newNode.energized, source: newNode.source }
        });
      }
    }

    return changes;
  }

  /**
   * Get active paths for UI animation
   */
  getActivePaths(state: GlobalState): {
    nodeId: string;
    source: SourceType;
    edgeIds: string[];
    direction: 'FORWARD' | 'REVERSE';
  }[] {
    const result = this.solve(state);
    const activePaths: {
      nodeId: string;
      source: SourceType;
      edgeIds: string[];
      direction: 'FORWARD' | 'REVERSE';
    }[] = [];

    for (const [nodeId, nodeState] of result.nodes) {
      if (nodeState.energized && nodeState.activePath && nodeState.activePath.length > 0) {
        // Determine direction based on source
        // If power is coming from ATS to BUS3, it's a reverse (backfeed)
        const isBackfeed = nodeId === 'BUS3' &&
          (nodeState.source === SourceType.GEN || nodeState.source === SourceType.ATS_NORMAL || nodeState.source === SourceType.ATS_EMERG);

        activePaths.push({
          nodeId,
          source: nodeState.source,
          edgeIds: nodeState.activePath,
          direction: isBackfeed ? 'REVERSE' : 'FORWARD'
        });
      }
    }

    return activePaths;
  }
}

export default PowerFlowSolver;

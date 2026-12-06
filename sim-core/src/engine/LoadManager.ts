/**
 * LoadManager - Manages load tiers, redundancy pairs, and load shedding
 */

import {
  LoadsConfig,
  RedundancyConfig,
  LoadSheddingConfig,
  RedundancyPair,
  CircuitConfig,
  CircuitState,
  LoadTier,
  GlobalState,
  SheddingProfile
} from '../types';

export interface RedundancyStatus {
  system: string;
  mainEnergized: boolean;
  backupEnergized: boolean;
  status: 'BOTH_OK' | 'MAIN_ONLY' | 'BACKUP_ONLY' | 'BOTH_LOST';
  main: { panelId: string; circuitId: string };
  backup: { panelId: string; circuitId: string };
}

export interface SheddingSuggestion {
  circuit: CircuitConfig;
  action: 'SUGGEST_OPEN' | 'KEEP';
  reason: string;
}

export class LoadManager {
  private loadsConfig: LoadsConfig;
  private redundancyConfig: RedundancyConfig;
  private sheddingConfig: LoadSheddingConfig;

  // Map panel to its parent bus
  private panelToBusMap: Map<string, string>;

  constructor(
    loadsConfig: LoadsConfig,
    redundancyConfig: RedundancyConfig,
    sheddingConfig: LoadSheddingConfig
  ) {
    this.loadsConfig = loadsConfig;
    this.redundancyConfig = redundancyConfig;
    this.sheddingConfig = sheddingConfig;

    this.panelToBusMap = new Map();
    for (const [panelId, panel] of Object.entries(loadsConfig.panels)) {
      if (!panel.busId) throw new Error(`loads.panels.${panelId}.busId: 缺少显式母线归属`);
      this.panelToBusMap.set(panelId, panel.busId);
    }
  }

  /**
   * Get bus ID for a panel
   */
  getBusForPanel(panelId: string): string {
    return this.panelToBusMap.get(panelId) || 'UNKNOWN';
  }

  /**
   * Check if a circuit is energized based on its parent bus state
   */
  isCircuitEnergized(panelId: string, state: GlobalState, circuitId?: string): boolean {
    const circuit = this.loadsConfig.panels[panelId]?.circuits.find(c => c.circuitId === circuitId);
    if (circuitId && !circuit) return false;
    // Explicit series isolators remain necessary even when a modeled terminal node is live.
    if (circuit?.switchIds?.some(id => {
      const breaker = state.breakers[id];
      if (breaker) return breaker.contact !== 'CLOSED' || breaker.pos !== 'CONNECTED';
      if (state.switches[id]) return state.switches[id].contact !== 'CLOSED';
      return state.ats[id]?.contacts.OUTPUT_ISOLATOR !== 'CLOSED';
    })) return false;
    if (circuit?.nodeId) return state.nodes[circuit.nodeId]?.energized === true;
    const busId = this.getBusForPanel(panelId);
    return state.nodes[busId]?.energized || false;
  }

  /**
   * Get all circuits for a specific tier
   */
  getCircuitsByTier(tier: LoadTier): CircuitConfig[] {
    const circuits: CircuitConfig[] = [];

    for (const panel of Object.values(this.loadsConfig.panels)) {
      for (const circuit of panel.circuits) {
        if (circuit.tier === tier) {
          circuits.push(circuit);
        }
      }
    }

    return circuits;
  }

  /**
   * Alias for getCircuitsByTier (for compatibility)
   */
  getLoadsByTier(tier: LoadTier): CircuitConfig[] {
    return this.getCircuitsByTier(tier);
  }

  /**
   * Get all circuits with specific tags
   */
  getCircuitsByTags(tags: string[]): CircuitConfig[] {
    const circuits: CircuitConfig[] = [];

    for (const panel of Object.values(this.loadsConfig.panels)) {
      for (const circuit of panel.circuits) {
        if (circuit.tags && circuit.tags.some(t => tags.includes(t))) {
          circuits.push(circuit);
        }
      }
    }

    return circuits;
  }

  /**
   * Check redundancy pair status
   */
  checkRedundancy(pair: RedundancyPair, state: GlobalState): RedundancyStatus {
    const mainEnergized = this.isCircuitEnergized(pair.main.panelId, state, pair.main.circuitId);
    const backupEnergized = this.isCircuitEnergized(pair.backup.panelId, state, pair.backup.circuitId);

    let status: 'BOTH_OK' | 'MAIN_ONLY' | 'BACKUP_ONLY' | 'BOTH_LOST';

    if (mainEnergized && backupEnergized) {
      status = 'BOTH_OK';
    } else if (mainEnergized && !backupEnergized) {
      status = 'MAIN_ONLY';
    } else if (!mainEnergized && backupEnergized) {
      status = 'BACKUP_ONLY';
    } else {
      status = 'BOTH_LOST';
    }

    return {
      system: pair.system,
      mainEnergized,
      backupEnergized,
      status,
      main: pair.main,
      backup: pair.backup
    };
  }

  /**
   * Check all redundancy pairs
   */
  checkAllRedundancy(state: GlobalState): RedundancyStatus[] {
    return this.redundancyConfig.pairs.map(pair =>
      this.checkRedundancy(pair, state)
    );
  }

  /**
   * Get critical systems with lost redundancy
   */
  getCriticalSystemsAtRisk(state: GlobalState): RedundancyStatus[] {
    return this.checkAllRedundancy(state).filter(
      status => status.status !== 'BOTH_OK'
    );
  }

  /**
   * Get load shedding suggestions for a profile
   * Returns circuits that should be shed based on tier
   */
  getSheddingSuggestions(profileId: string, state?: GlobalState): CircuitConfig[] {
    const profile = this.sheddingConfig.profiles.find(p => p.id === profileId);
    if (!profile) {
      throw new Error(`Unknown shedding profile: ${profileId}`);
    }

    const suggestions: CircuitConfig[] = [];

    for (const strategy of profile.strategy) {
      if (strategy.action === 'SUGGEST_OPEN') {
        const circuits = this.getCircuitsByTier(strategy.tier);
        suggestions.push(...circuits);
      }
    }

    return suggestions;
  }

  /**
   * Get detailed load shedding suggestions for a profile
   */
  getDetailedSheddingSuggestions(profileId: string, state: GlobalState): SheddingSuggestion[] {
    const profile = this.sheddingConfig.profiles.find(p => p.id === profileId);
    if (!profile) {
      throw new Error(`Unknown shedding profile: ${profileId}`);
    }

    const suggestions: SheddingSuggestion[] = [];

    for (const strategy of profile.strategy) {
      const circuits = this.getCircuitsByTier(strategy.tier);

      for (const circuit of circuits) {
        const isEnergized = this.isCircuitEnergized(circuit.panelId, state, circuit.circuitId);

        if (isEnergized && strategy.action === 'SUGGEST_OPEN') {
          suggestions.push({
            circuit,
            action: 'SUGGEST_OPEN',
            reason: `教学建议，未进行真实容量校核：${strategy.note || `${strategy.tier} 级负荷建议切除`}`
          });
        } else if (strategy.action === 'KEEP') {
          suggestions.push({
            circuit,
            action: 'KEEP',
            reason: strategy.note || `${strategy.tier} 级负荷必须保留`
          });
        }
      }
    }

    return suggestions;
  }

  /**
   * Get circuits to shed (only SUGGEST_OPEN ones)
   */
  getCircuitsToShed(profileId: string, state: GlobalState): CircuitConfig[] {
    const suggestions = this.getDetailedSheddingSuggestions(profileId, state);
    return suggestions
      .filter(s => s.action === 'SUGGEST_OPEN')
      .map(s => s.circuit);
  }

  /**
   * Get circuit state with energized status
   */
  getCircuitState(circuit: CircuitConfig, state: GlobalState): CircuitState {
    return {
      loadId: circuit.loadId,
      origin: circuit.origin,
      panelId: circuit.panelId,
      circuitId: circuit.circuitId,
      name: circuit.name,
      tier: circuit.tier,
      energized: this.isCircuitEnergized(circuit.panelId, state, circuit.circuitId),
      tags: circuit.tags || [],
      uncertain: circuit.uncertain
    };
  }

  /**
   * Get all circuits with state
   */
  getAllCircuitsWithState(state: GlobalState): CircuitState[] {
    const circuits: CircuitState[] = [];

    for (const panel of Object.values(this.loadsConfig.panels)) {
      for (const circuit of panel.circuits) {
        circuits.push(this.getCircuitState(circuit, state));
      }
    }

    return circuits;
  }

  /**
   * Get summary statistics
   */
  getSummary(state: GlobalState): {
    total: number;
    energized: number;
    byTier: Record<LoadTier, { total: number; energized: number }>;
    criticalAtRisk: number;
  } {
    const circuits = this.getAllCircuitsWithState(state);
    const redundancy = this.checkAllRedundancy(state);

    const byTier: Record<LoadTier, { total: number; energized: number }> = {
      'L0': { total: 0, energized: 0 },
      'L1': { total: 0, energized: 0 },
      'L2': { total: 0, energized: 0 }
    };

    for (const circuit of circuits) {
      byTier[circuit.tier].total++;
      if (circuit.energized) {
        byTier[circuit.tier].energized++;
      }
    }

    return {
      total: circuits.length,
      energized: circuits.filter(c => c.energized).length,
      byTier,
      criticalAtRisk: redundancy.filter(r => r.status === 'BOTH_LOST').length
    };
  }

  /**
   * Get panel info
   */
  getPanelInfo(panelId: string): { label: string; circuits: CircuitConfig[] } | undefined {
    const panel = this.loadsConfig.panels[panelId];
    if (!panel) return undefined;

    return {
      label: panel.label,
      circuits: panel.circuits
    };
  }

  /**
   * Get all panel IDs
   */
  getPanelIds(): string[] {
    return Object.keys(this.loadsConfig.panels);
  }

  /**
   * Get redundancy pairs
   */
  getRedundancyPairs(): RedundancyPair[] {
    return [...this.redundancyConfig.pairs];
  }

  /**
   * Get available shedding profiles
   */
  getSheddingProfiles(): SheddingProfile[] {
    return [...this.sheddingConfig.profiles];
  }
}

export default LoadManager;

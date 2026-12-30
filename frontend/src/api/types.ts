export type Verdict = 'malicious' | 'suspicious' | 'benign' | 'unknown'
export type IndicatorType = 'domain' | 'ipv4' | 'ipv6' | 'url' | 'hash' | 'email' | 'certificate'
export type LinkStatus = 'observed' | 'correlated' | 'inferred'
export type Severity = 'low' | 'medium' | 'high' | 'critical'
export type IncidentStatus = 'open' | 'investigating' | 'contained' | 'closed'

export interface User { id: string; email: string; name: string; role: 'viewer' | 'analyst' | 'admin'; organisation: { id: string; name: string; is_demo: boolean } }
export interface Session { access_token: string; expires_in: number; user: User }
export interface Paged<T> { items: T[]; total: number; page: number; page_size: number; pages: number }

export interface Indicator {
  id: string; type: IndicatorType; value: string; state: 'discovered' | 'analysed'; classification: Verdict; risk_score: number | null; confidence: number | null
  critical_confirmed: boolean; first_seen: string | null; last_seen: string | null; synthetic: boolean
}
export interface Ref { id: string; type: IndicatorType; value: string }

export interface Factor { text: string; points: number; evidence: string[] }
export interface Dimension { score: number | null; base_weight: number; effective_weight: number; contribution: number; factors: Factor[]; missing: string | null }
export type DimensionKey = 'reputation' | 'relationship' | 'infrastructure' | 'behavioural' | 'historical'
export interface Risk {
  model_version: string; as_of: string; score: number; category: string; confidence: number; confidence_parts: Record<string, number>
  dimensions: Record<DimensionKey, Dimension>; missing_information: string[]; classification: Verdict; critical_confirmed: boolean; note: string
}
export interface SourceVerdict { source: string; classification: Verdict; score: number | null; observed_at: string; reliability: number; freshness: number; weight: number; summary: string; evidence: string[] }
export interface Disagreement {
  status: 'no_verdicts' | 'single_source' | 'conflict' | 'partial' | 'agreement' | 'assumed'; verdicts: SourceVerdict[]; conflict: number; assessment: Verdict
  assessment_confidence: number; sources_without_verdict: string[]; explanation: string
}

export interface Stage { key: string; label: string; status: 'pending' | 'running' | 'completed' | 'failed'; started_at: string | null; duration_ms: number | null; detail: string; metrics: Record<string, number> }
export interface EdgeFactor { kind: string; text: string; strength: number }
export interface GraphEdge {
  id: string; source: string; target: string; type: string; status: LinkStatus; confidence: number; explanation: string; origin: string; factors: EdgeFactor[]; evidence: string[]; first_seen: string; last_seen: string
}
export interface GraphNode {
  id: string; kind: 'indicator' | 'incident'; type: IndicatorType | 'incident'; value: string; title?: string; severity?: Severity; state?: string; classification: Verdict | 'case'; risk_score: number | null
  confidence?: number | null; critical_confirmed: boolean; first_seen: string | null; last_seen?: string | null; cluster: number | null; centrality: number; hop?: number | null; incident_ids: string[]
}
export interface Graph { nodes: GraphNode[]; edges: GraphEdge[]; truncated: boolean; as_of: string }
export interface Cluster { cluster: number; size: number; suspicious_or_malicious: number; suspicious_ratio: number; density: number; hub: Ref; shared_infrastructure: string[]; members: Ref[] }

export interface InvisibleConnection extends GraphEdge { other: Ref & { classification: Verdict } }
export interface EvidencePath { target: Ref; hops: number; confidence: number; path: Ref[]; steps: { type: string; status: LinkStatus; confidence: number; explanation: string; evidence: string[] }[] }
export interface ProviderOutcome { source: string; name: string; status: string; findings: number; links: number; latency_ms: number; attempts: number; message: string }
export interface InvestigationResult {
  notes: string[]; summary: string; risk: Risk; disagreement: Disagreement; providers: ProviderOutcome[]; invisible_connections: InvisibleConnection[]; paths_to_malicious: EvidencePath[]
  related_incidents: { id: string; number: number; title: string; severity: Severity; status: IncidentStatus; hops: number; via: string }[]
  recommendations: { priority: number; text: string; why: string; evidence: string[] }[]
  identity: { type: string; value: string; previously_known: boolean; lexical: { entropy: number; length: number; lure_words: string[]; punycode: boolean; impersonation: { brand: string; method: string; strength: number } | null } | null }
}
export interface InvestigationRow { id: string; status: 'queued' | 'running' | 'completed' | 'failed'; indicator: Indicator; created_at: string; completed_at: string | null; error: string | null }
export interface Investigation extends InvestigationRow { stages: Stage[]; result: InvestigationResult | null }

export interface Observation { at: string; source: string; classification: Verdict; score: number | null; summary: string; evidence: string[] }
export interface IndicatorDetail extends Indicator { attributes: Record<string, Record<string, unknown>>; disagreement: Disagreement; latest_investigation_id: string | null; observations: Observation[]; feedback: { verdict: string; comment: string; at: string }[] }
export interface RiskPoint { at: string; score: number; confidence: number }
export interface History { indicator: Indicator; available: boolean; message?: string; first?: string; last?: string; changes: { at: string; kind: 'observation' | 'relationship'; text: string; classification: string; source: string; evidence: string[] }[]; risk: RiskPoint[] }
export interface Snapshot { as_of: string; indicator: Indicator; risk: Risk; disagreement: Disagreement; graph: Graph; observation_count: number }

export type GeneGroup = 'infrastructure' | 'certificate' | 'naming' | 'classification' | 'associations' | 'behaviour'
export interface Dna {
  indicator: { id: string; type: IndicatorType; value: string; classification: Verdict; risk_score: number | null }; fingerprint: string; first_seen: string | null; last_seen: string | null; genes: Record<GeneGroup, string[]>
  strand: { group: GeneGroup; trait: string; position: number; intensity: number }[]; reputation_history: { at: string; source: string; classification: Verdict; score: number | null; category: string; summary: string; evidence: string[] }[]
  associated: (Ref & { relationship: string; status: LinkStatus; confidence: number })[]; behaviour: { at: string; type: string; title: string; severity: number }[]
  closest?: { id: string; value: string; classification: Verdict; similarity: number; explanation: string }[]
}
export interface DnaComparison { a: Dna; b: Dna; similarity: number; compared_weight: number; explanation: string; caution: string; groups: { group: GeneGroup; weight: number; similarity: number | null; shared: string[]; only_a: string[]; only_b: string[] }[] }

export interface TimelineEntry {
  kind: 'event' | 'intelligence'; id: string; at: string; type: string; title: string; label: 'OBSERVED' | 'UNCONFIRMED'; confidence: number; severity: number; indicator: Ref | null; asset: string | null; evidence: string[]
  technique: { id: string; name: string; tactic: string; confidence: number; label: string } | null; attributes: Record<string, unknown>
}
export interface Reconstruction { timeline: TimelineEntry[]; links: { source: string; target: string; label: 'CORRELATED' | 'INFERRED'; confidence: number; reason: string }[]; tactics: { tactic: string; events: number }[]; gaps: string[]; note: string }

export interface Prediction {
  label: 'PREDICTION'; model_version: string; indicator: Ref; as_of: string; history: RiskPoint[]; confidence: number; uncertainty: string[]; disclaimer: string
  forecast: { available: boolean; reason?: string; points: { at: string; days: number; score: number; low: number; high: number }[]; trend_per_week?: number; backtest_mae: number | null; backtest_points?: number; interval?: string }
  scenarios: { kind: string; title: string; probability: number; confidence: number; supporting: { text: string; evidence: string[] }[]; assumptions: string[]; uncertainty: string; verify: string }[]
  related: (Ref & { score: number; classification: Verdict; shared: string[] })[]
  similar_incidents: { incident_id: string; number: number; title: string; severity: Severity; status: IncidentStatus; similarity: number; closest_indicator: string; why: string }[]
}

export type SimAction = { type: 'block_indicator' | 'isolate_asset' | 'remove_relationship' | 'set_condition'; target_id: string; value?: 'malicious' | 'suspicious' | 'benign'; at?: string }
export interface SimState { nodes: number; edges: number; components: number; largest_component: number; threatening_nodes: number; exposed_assets: number; modelled_exposure: number; assets: { id: string; name: string; kind: string; criticality: number; exposure: number }[] }
export interface SimResult {
  label: 'SIMULATED'; baseline: SimState; simulated: SimState; delta: Record<string, number>; focus_risk: { before: number; after: number | null; before_category: string; after_category: string }; graph: Pick<Graph, 'nodes' | 'edges'>
  removed_nodes: string[]; removed_edges: string[]; counterfactual: { requested: boolean; note: string; events: { id: string; at: string; title: string; severity: number; indicator: string; blocked_by: string; evidence: string[] }[] }; assumptions: string[]; note: string
}
export interface Simulation { id: string; name: string; status: string; focus_indicator_id: string; actions: SimAction[]; result: SimResult | null; created_at: string }
export interface Asset { id: string; name: string; kind: string; criticality: number; events: number }

export interface Evidence { id: string; code: string; type: string; source: string; observed_at: string; collected_at: string; summary: string; reference: string; sha256: string; reliability: number; confidence: number; indicator_id: string | null; incident_id: string | null; synthetic: boolean }
export interface EvidenceDetail extends Evidence {
  payload: Record<string, unknown>; integrity: { valid: boolean; stored: string; recomputed: string; checked_at: string }; indicator: Indicator | null; incident: { id: string; code: string; title: string } | null
  supports: { id: string; text: string; status: LinkStatus; confidence: number }[]; corroborating: { code: string; source: string; summary: string }[]
}
export interface EvidencePage extends Paged<Evidence> { facets: { types: string[]; sources: string[] } }
export interface AuditPage extends Paged<{ seq: number; at: string; actor: string; action: string; target: string; hash: string }> { chain: { valid: boolean; entries?: number; broken_at?: number } }

export interface Incident { id: string; number: number; code: string; title: string; description: string; severity: Severity; status: IncidentStatus; assignee_id: string | null; assignee: string | null; created_at: string; updated_at: string; closed_at: string | null; indicator_count: number | null }
export interface IncidentDetail extends Incident { indicators: Indicator[]; notes: { id: string; author: string | null; body: string; at: string }[]; history: { at: string; action: string; actor: string | null; detail: Record<string, unknown> }[]; evidence: Evidence[] }

export interface CopilotAnswer { question: string; mode: 'llm' | 'rules' | 'none'; model?: string; claims: { text: string; basis: 'verified' | 'third_party' | 'inference'; refs: string[] }[]; uncertainty: string; notice: string | null; records_searched: number; suggested: string[] }
export interface Report { id: string; sha256: string; content: { title: string; generated_at: string; sections: { number: number; title: string; items: { text: string; basis: 'verified' | 'third_party' | 'inference'; evidence: string[] }[] }[] } }

export interface Source { key: string; name: string; kind: string; reliability: number; description: string; status: string; healthy: boolean; last_checked_at: string | null; latency_ms: number | null; successes: number; failures: number }
export interface Overview {
  workspace: { name: string; is_demo: boolean; notice: string | null; suggested: string[] }; indicators: { total: number; analysed: number; suspicious: number; critical: number; by_classification: Partial<Record<Verdict, number>> }
  investigations: { active: number; total: number }; relationships: { total: number; derived: number; new_30d: number }; incidents: { open: number; high_risk: number }; sources: { healthy: number; total: number; items: Source[] }; generated_at: string
}
export interface Trends { buckets: { start: string; malicious: number; suspicious: number; benign: number; events: number; relationships: number; incidents: number }[] }
export interface RiskDistribution { histogram: { from: number; to: number; count: number }[]; categories: Record<string, number>; classification: Record<string, number>; types: Record<string, number>; unscored: number }
export interface SourceReliability extends Source { observations: number; compared: number; agreement: number | null }
export interface GraphStats { by_type: Record<string, number>; by_status: Record<string, number>; mean_confidence: number }
export interface Activity { id: string; at: string; kind: string; message: string; level: 'info' | 'signal' | 'warning' | 'critical'; indicator_id: string | null; incident_id: string | null }
export interface Anomaly { id: string; subject: string; at: string; score: number; detectors: Record<string, number>; features: Record<string, number>; deviations: { feature: string; label: string; value: number; deviation: number }[]; explanation: string }
export interface AnomalyModel { name: string; version: string; dataset: string; trained_at: string; metrics: { evaluated_rows: number; labelled: boolean; precision?: number; recall?: number; f1?: number; false_positive_rate?: number; average_precision?: number; true_anomalies?: number; missed?: number; false_positives?: number } }
export interface Health { status: string; database: boolean; task_mode: string; live_providers: boolean; copilot: 'llm' | 'rules'; demo_available: boolean }

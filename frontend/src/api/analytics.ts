import { get } from './client'
import type { Activity, GraphStats, Overview, RiskDistribution, SourceReliability, Trends } from './types'

export const overview = () => get<Overview>('/analytics/overview')
export const trends = (days = 120) => get<Trends>('/analytics/threat-trends', { days })
export const riskDistribution = () => get<RiskDistribution>('/analytics/risk-distribution')
export const sourceReliability = () => get<SourceReliability[]>('/analytics/source-reliability')
export const graphStatistics = () => get<GraphStats>('/analytics/graph-statistics')
export const activity = (limit = 30) => get<Activity[]>('/activity', { limit })

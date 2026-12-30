import { get, post } from './client'
import type { Dna, DnaComparison, History, Indicator, IndicatorDetail, Investigation, Paged, Prediction, Snapshot } from './types'

export interface SearchQuery { q?: string; type?: string; classification?: string; state?: string; min_risk?: number; sort?: string; page?: number; page_size?: number }
export const analyze = (indicator: string) => post<Investigation>('/intelligence/analyze', { indicator })
export const search = (q: SearchQuery, signal?: AbortSignal) => get<Paged<Indicator>>('/intelligence/search', { ...q }, signal)
export const detail = (id: string) => get<IndicatorDetail>(`/intelligence/${id}`)
export const history = (id: string) => get<History>(`/intelligence/history/${id}`)
export const snapshot = (id: string, at: string) => get<Snapshot>(`/intelligence/${id}/snapshot`, { at })
export const dna = (id: string) => get<Dna>(`/intelligence/${id}/dna`)
export const compareDna = (a: string, b: string) => get<DnaComparison>('/intelligence/dna/compare', { a, b })
export const prediction = (id: string) => get<Prediction>(`/intelligence/${id}/prediction`)
export const feedback = (id: string, verdict: string, comment = '') => post<{ saved: boolean }>(`/intelligence/${id}/feedback`, { verdict, comment })

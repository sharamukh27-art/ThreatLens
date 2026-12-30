import { get, post } from './client'
import type { DimensionKey, Risk } from './types'

export const latest = (id: string) => get<Risk>(`/risk/${id}`)
export const assess = (indicator_id: string) => post<Risk>('/risk/assess', { indicator_id })
export const model = () => get<{ version: string; weights: Record<DimensionKey, number> }>('/risk/model')

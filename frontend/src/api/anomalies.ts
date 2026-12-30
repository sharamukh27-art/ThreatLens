import { get, post } from './client'
import type { Anomaly, AnomalyModel, Paged } from './types'

export const list = (page = 1, page_size = 10) => get<Paged<Anomaly>>('/anomalies', { page, page_size })
export const model = () => get<AnomalyModel | null>('/anomalies/model')
export const run = () => post<{ flagged: number; model_version: string }>('/anomalies/analyze', {})

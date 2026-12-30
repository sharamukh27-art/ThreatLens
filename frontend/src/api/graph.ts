import { get } from './client'
import type { Cluster, Graph } from './types'

export const whole = () => get<Graph>('/graph')
export const around = (id: string, hops = 2) => get<Graph>(`/graph/indicator/${id}`, { hops })
export const neighborhood = (id: string) => get<Graph>(`/graph/neighborhood/${id}`)
export const clusters = () => get<Cluster[]>('/graph/clusters')

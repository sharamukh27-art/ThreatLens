import { get, post } from './client'
import type { Asset, Paged, SimAction, Simulation } from './types'

export const create = (b: { name: string; focus_indicator_id: string; actions: SimAction[] }) => post<Simulation>('/simulation/create', b)
export const run = (id: string) => post<Simulation>(`/simulation/${id}/run`)
export const one = (id: string) => get<Simulation>(`/simulation/${id}`)
export const list = () => get<Paged<Simulation>>('/simulation', { page_size: 10 })
export const assets = () => get<Asset[]>('/assets')

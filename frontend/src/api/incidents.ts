import { get, patch, post } from './client'
import type { Incident, IncidentDetail, IncidentStatus, Paged, Severity } from './types'

export interface NewIncident { title: string; description?: string; severity: Severity; assignee_id?: string | null; indicator_ids?: string[] }
export interface IncidentChange { title?: string; description?: string; severity?: Severity; status?: IncidentStatus; assignee_id?: string | null; add_indicator_ids?: string[]; remove_indicator_ids?: string[] }
export const list = (q: { status?: string; severity?: string; page?: number; page_size?: number } = {}) => get<Paged<Incident>>('/incidents', q)
export const one = (id: string) => get<IncidentDetail>(`/incidents/${id}`)
export const create = (b: NewIncident) => post<Incident>('/incidents', b)
export const update = (id: string, b: IncidentChange) => patch<IncidentDetail>(`/incidents/${id}`, b)
export const addNote = (id: string, body: string) => post<IncidentDetail>(`/incidents/${id}/notes`, { body })
export const addEvent = (id: string, b: { occurred_at: string; type: string; title: string; severity: number; status: string; indicator_id?: string; asset_id?: string }) => post<{ id: string; evidence: string }>(`/incidents/${id}/events`, b)

import { get, post } from './client'
import type { AuditPage, EvidenceDetail, EvidencePage } from './types'

export const list = (q: { q?: string; type?: string; source?: string; indicator_id?: string; page?: number; page_size?: number }) => get<EvidencePage>('/evidence', q)
export const one = (idOrCode: string) => get<EvidenceDetail>(`/evidence/${idOrCode}`)
export const create = (b: { type: string; summary: string; source_name: string; reference?: string; observed_at: string; reliability?: number; confidence?: number; indicator_id?: string; incident_id?: string }) => post<EvidenceDetail>('/evidence', b)
export const audit = (page = 1) => get<AuditPage>('/evidence/audit', { page, page_size: 30 })

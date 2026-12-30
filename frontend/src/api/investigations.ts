import { get, post, raw } from './client'
import type { CopilotAnswer, Investigation, InvestigationRow, Paged, Reconstruction, Report } from './types'

export const list = (page = 1, page_size = 20) => get<Paged<InvestigationRow>>('/investigations', { page, page_size })
export const one = (id: string) => get<Investigation>(`/investigations/${id}`)
export const ask = (id: string, question: string) => post<CopilotAnswer>(`/investigations/${id}/ask`, { question })
export const report = (id: string) => post<Report>(`/investigations/${id}/report`)
export const reportPdf = async (id: string) => (await raw('GET', `/investigations/reports/${id}.pdf`)).blob()
export const reconstruct = (by: { incident_id?: string; indicator_id?: string }) => get<Reconstruction>('/reconstruction', by)
export const eventTypes = () => get<string[]>('/reconstruction/event-types')

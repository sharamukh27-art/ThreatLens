import type { ReactNode } from 'react'

/** Shared look for Recharts: recessive grid, mono ticks, text in text colours. */
export const AXIS = { stroke: '#34343a', tick: { fill: '#9b9b9f', fontSize: 11, fontFamily: 'IBM Plex Mono' }, tickLine: false } as const
export const GRID = { stroke: '#1f1f23', vertical: false } as const
export const CYAN = '#2fb4c8'
export const Tip = ({ children }: { children: ReactNode }) => <div className="bg-line px-3 py-2 text-[12.5px] shadow-xl">{children}</div>
export const Key = ({ items }: { items: { color: string; label: string; dash?: boolean }[] }) => <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-mute">{items.map((i) => <span key={i.label} className="flex items-center gap-2"><span className="w-4 border-t-2" style={{ borderColor: i.color, borderStyle: i.dash ? 'dashed' : 'solid' }} />{i.label}</span>)}</div>

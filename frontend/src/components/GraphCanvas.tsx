import cytoscape, { type Core, type ElementDefinition } from 'cytoscape'
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import type { Graph, GraphEdge, GraphNode } from '@/api/types'
import { play } from '@/audio/engine'
import { CRITICAL, middle, VERDICT } from '@/lib/format'
import { useReduced } from '@/state/prefs'

export interface GraphHandle { fit(): void; zoom(k: number): void; focus(id: string): void }
export interface GraphProps {
  graph: Pick<Graph, 'nodes' | 'edges'>
  root?: string | null
  selected?: string | null
  onSelect?(id: string | null, kind: 'node' | 'edge' | null): void
  /** Edges and nodes for which this returns true are dimmed. */
  dimmed?: Set<string>
  /** Drawn as removed: outline only. Used by the simulator. */
  removed?: Set<string>
  /** Ids that just arrived. They ignite in sequence. */
  fresh?: Set<string>
  /** Reveal the graph outward from the root, hop by hop. */
  reveal?: boolean
  label: string
  className?: string
}

const SHAPE: Record<string, cytoscape.Css.NodeShape> = { domain: 'hexagon', ipv4: 'rectangle', ipv6: 'rectangle', url: 'rhomboid', hash: 'octagon', certificate: 'diamond', email: 'round-tag' as cytoscape.Css.NodeShape, incident: 'vee' }
export const GLYPH: { type: string; label: string; d: string }[] = [
  { type: 'domain', label: 'Domain', d: 'M3 1h8l3 6-3 6H3L0 7z' }, { type: 'ip', label: 'IP address', d: 'M1 1h12v12H1z' }, { type: 'url', label: 'URL', d: 'M0 2h10l4 10H4z' }, { type: 'hash', label: 'File', d: 'M4 0h6l4 4v6l-4 4H4L0 10V4z' },
  { type: 'certificate', label: 'Certificate', d: 'M7 0l7 7-7 7-7-7z' }, { type: 'email', label: 'Email', d: 'M0 2h9l5 5-5 5H0z' }, { type: 'incident', label: 'Incident', d: 'M0 0l7 4 7-4-7 14z' },
]

const color = (n: GraphNode) => (n.kind === 'incident' ? '#f5f3f0' : n.critical_confirmed ? CRITICAL : n.classification === 'case' ? '#f5f3f0' : VERDICT[n.classification].color)
const nodeEl = (n: GraphNode): ElementDefinition => ({ group: 'nodes', data: { id: n.id, label: n.kind === 'incident' ? n.value : middle(n.type === 'certificate' ? `cert ${n.value.slice(5, 13)}` : n.type === 'hash' ? `${n.value.slice(0, 10)}…` : n.value.replace(/^https?:\/\//, ''), 26), type: n.type, color: color(n), critical: n.critical_confirmed ? 1 : 0, size: 20 + n.centrality * 52 } })
const edgeEl = (e: GraphEdge): ElementDefinition => ({ group: 'edges', data: { id: e.id, source: e.source, target: e.target, status: e.type === 'part_of_incident' ? 'case' : e.status, conf: e.confidence } })

const STYLE: cytoscape.StylesheetJson = [
  { selector: 'node', style: { width: 'data(size)', height: 'data(size)', 'background-color': '#17171a', 'border-width': 2, 'border-color': 'data(color)', label: 'data(label)', color: '#c9c5bf', 'font-family': 'IBM Plex Mono', 'font-size': 10, 'text-valign': 'bottom', 'text-margin-y': 6, 'text-background-color': '#0b0b0d', 'text-background-opacity': 0.75, 'text-background-padding': '2px', 'min-zoomed-font-size': 7 } },
  ...Object.entries(SHAPE).map(([t, shape]) => ({ selector: `node[type="${t}"]`, style: { shape } })),
  { selector: 'node[critical=1]', style: { 'background-color': CRITICAL, 'background-opacity': 0.85 } },
  { selector: 'node[type="incident"]', style: { 'background-color': '#f5f3f0', 'border-width': 0, width: 18, height: 18 } },
  { selector: 'edge', style: { width: 'mapData(conf, 0.3, 1, 1, 2.4)', 'line-color': '#4b4b52', 'curve-style': 'bezier', opacity: 0.85 } },
  { selector: 'edge[status="correlated"]', style: { 'line-color': '#e0521d', 'line-style': 'dashed', 'line-dash-pattern': [7, 4] } },
  { selector: 'edge[status="inferred"]', style: { 'line-color': '#b0692f', 'line-style': 'dotted' } },
  { selector: 'edge[status="case"]', style: { 'line-color': '#6f6d6a', width: 1, 'line-style': 'dotted' } },
  { selector: '.near', style: { 'line-color': '#ff8a32', opacity: 1, 'z-index': 5 } },
  { selector: 'node:selected, node.root', style: { 'border-width': 4, 'underlay-color': '#ff5a1f', 'underlay-opacity': 0.28, 'underlay-padding': 9, color: '#f5f3f0' } },
  { selector: 'edge:selected', style: { 'line-color': '#ffb15c', width: 4 } },
  { selector: 'node.far, edge.far', style: { opacity: 0.22 } },
  { selector: '.dim', style: { opacity: 0.1 } },
  { selector: 'node.removed', style: { 'background-opacity': 0, 'border-style': 'dashed', 'border-color': '#62d8e8', opacity: 0.6 } },
  { selector: 'edge.removed', style: { 'line-color': '#62d8e8', 'line-style': 'dotted', opacity: 0.35 } },
  { selector: '.hidden', style: { opacity: 0 } },
]

export const GraphCanvas = forwardRef<GraphHandle, GraphProps>(function GraphCanvas({ graph, root, selected, onSelect, dimmed, removed, fresh, reveal, label, className = '' }, ref) {
  const host = useRef<HTMLDivElement>(null), over = useRef<HTMLCanvasElement>(null)
  const cy = useRef<Core | null>(null)
  const pick = useRef(onSelect)
  pick.current = onSelect
  const still = useReduced()
  /** Edge id to the moment its pulse began. */
  const pulses = useRef(new Map<string, number>())

  useImperativeHandle(ref, () => ({
    fit: () => cy.current?.animate({ fit: { eles: cy.current.elements(), padding: 40 }, duration: still ? 0 : 450 }),
    zoom: (k) => { const c = cy.current; if (c) c.animate({ zoom: { level: c.zoom() * k, renderedPosition: { x: c.width() / 2, y: c.height() / 2 } }, duration: still ? 0 : 180 }) },
    focus: (id) => { const c = cy.current, n = c?.getElementById(id); if (c && n?.length) c.animate({ center: { eles: n }, zoom: Math.max(c.zoom(), 1.1), duration: still ? 0 : 500 }) },
  }), [still])

  useEffect(() => {
    const c = cytoscape({ container: host.current!, style: STYLE, minZoom: 0.2, maxZoom: 3.5, wheelSensitivity: 0.25, boxSelectionEnabled: false })
    cy.current = c
    c.on('tap', (e) => { if (e.target === c) pick.current?.(null, null); else { play('click'); pick.current?.(e.target.id(), e.target.isNode() ? 'node' : 'edge') } })
    // Keep labels a readable size on screen whatever the zoom.
    const labels = () => { const z = c.zoom(); c.nodes().style('font-size', Math.min(24, Math.max(7, 11 / z))); const far = z < 0.5; c.nodes().forEach((n) => { n.style('text-opacity', far && !n.data('critical') && n.data('type') !== 'incident' && !n.hasClass('root') && !n.selected() ? 0 : 1) }) }
    // Zoomed far out, only confirmed-malicious entities, cases and the selection keep their names.
    c.on('zoom layoutstop select unselect', labels)
    const ro = new ResizeObserver(() => { const o = over.current; if (!o || c.destroyed()) return; c.resize(); o.width = o.clientWidth * devicePixelRatio; o.height = o.clientHeight * devicePixelRatio })
    ro.observe(host.current!)
    return () => { ro.disconnect(); c.destroy(); cy.current = null }
  }, [])

  // Add and remove elements in place, so positions survive an update.
  useEffect(() => {
    const c = cy.current!
    const want = new Set([...graph.nodes.map((n) => n.id), ...graph.edges.map((e) => e.id)])
    const before = c.nodes().length
    const timers: number[] = []
    const added: string[] = []
    c.batch(() => {
      c.elements().filter((x) => !want.has(x.id())).remove()
      for (const n of graph.nodes) { const el = c.getElementById(n.id); if (el.length) el.data(nodeEl(n).data); else { c.add(nodeEl(n)); added.push(n.id) } }
      for (const e of graph.edges) { const el = c.getElementById(e.id); if (el.length) el.data(edgeEl(e).data); else if (want.has(e.source) && want.has(e.target)) { c.add(edgeEl(e)); added.push(e.id) } }
    })
    if (added.length && c.nodes().length) {
      const first = before === 0
      if (first) c.layout({ name: 'concentric', concentric: (n: cytoscape.NodeSingular) => (n.id() === root ? 99 : n.degree(false)), levelWidth: () => 2, minNodeSpacing: 36, animate: false } as cytoscape.LayoutOptions).run()
      else added.forEach((id) => { const n = c.getElementById(id); if (n.isNode()) { const o = n.neighborhood('node').filter((x) => !added.includes(x.id()))[0]; n.position(o ? { x: o.position('x') + Math.cos(id.charCodeAt(0)) * 70, y: o.position('y') + Math.sin(id.charCodeAt(1)) * 70 } : { x: 0, y: 0 }) } })
      c.layout({ name: 'cose', randomize: false, animate: first || still ? false : 'end', animationDuration: 700, idealEdgeLength: () => 92, nodeRepulsion: () => 26000, nodeOverlap: 24, edgeElasticity: () => 90, gravity: 0.5, numIter: 1400, componentSpacing: 80, padding: 44, fit: true } as unknown as cytoscape.LayoutOptions).run()
    }
    const ignite = reveal && root ? new Set(want) : fresh
    if (ignite?.size && !still) {
      const hop = new Map<string, number>()
      if (reveal && root) c.elements().bfs({ root: c.getElementById(root), visit: (v, _e, _u, _i, d) => { hop.set(v.id(), d) } })
      const nodes = c.nodes().filter((n) => ignite.has(n.id()) && n.id() !== root), edges = c.edges().filter((e) => ignite.has(e.id()))
      nodes.addClass('hidden'); edges.addClass('hidden')
      const seq = nodes.toArray().sort((a, b) => (hop.get(a.id()) ?? 0) - (hop.get(b.id()) ?? 0))
      const when = new Map<string, number>()
      seq.forEach((n, i) => {
        const t = 350 + (hop.get(n.id()) ?? 1) * 420 + i * 75
        when.set(n.id(), t)
        timers.push(window.setTimeout(() => { n.removeClass('hidden'); n.style('underlay-opacity', 0.55); n.style('underlay-color', '#ff5a1f'); n.animate({ style: { 'underlay-opacity': 0 } }, { duration: 900, complete: () => n.removeStyle('underlay-opacity underlay-color') }); play('node') }, t))
      })
      edges.forEach((e) => {
        const t = Math.max(when.get(e.source().id()) ?? 200, when.get(e.target().id()) ?? 200) + 120
        timers.push(window.setTimeout(() => { e.removeClass('hidden'); pulses.current.set(e.id(), performance.now()); play('link') }, t))
      })
    }
    return () => { timers.forEach(clearTimeout); if (cy.current) c.elements().removeClass('hidden') }
  }, [graph, root, reveal, fresh, still])

  useEffect(() => {
    const c = cy.current!
    c.batch(() => {
      c.elements().removeClass('dim removed near far root').unselect()
      dimmed?.forEach((id) => c.getElementById(id).addClass('dim'))
      removed?.forEach((id) => c.getElementById(id).addClass('removed'))
      if (root) c.getElementById(root).addClass('root')
      const s = selected ? c.getElementById(selected) : null
      if (s?.length) {
        s.select()
        const near = s.isNode() ? s.closedNeighborhood() : c.collection().union(s).union((s as unknown as cytoscape.EdgeSingular).connectedNodes())
        near.edges().addClass('near')
        c.elements().difference(near).addClass('far')
      }
    })
  }, [graph, selected, dimmed, removed, root])

  // Energy travelling along active relationships. The loop runs only while there is something to draw.
  useEffect(() => {
    if (still) return
    let raf = 0
    const g = over.current!.getContext('2d')!
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const c = cy.current
      if (!c || document.hidden) return
      g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      g.clearRect(0, 0, g.canvas.width, g.canvas.height)
      const spark = (e: cytoscape.EdgeSingular, t: number, a: number) => {
        const p = e.sourceEndpoint(), q = e.targetEndpoint(), z = c.zoom(), o = c.pan()
        if (!p || !q || Number.isNaN(p.x)) return
        const x = (p.x + (q.x - p.x) * t) * z + o.x, y = (p.y + (q.y - p.y) * t) * z + o.y
        const r = g.createRadialGradient(x, y, 0, x, y, 11)
        r.addColorStop(0, `rgba(255,205,140,${a})`); r.addColorStop(0.3, `rgba(255,110,40,${a * 0.6})`); r.addColorStop(1, 'rgba(255,90,31,0)')
        g.fillStyle = r
        g.fillRect(x - 11, y - 11, 22, 22)
      }
      pulses.current.forEach((t0, id) => { const t = (now - t0) / 750, e = c.getElementById(id); if (t >= 1 || !e.length) pulses.current.delete(id); else spark(e as unknown as cytoscape.EdgeSingular, t, 1 - t * 0.4) })
      c.edges('.near').not('.removed').forEach((e, i) => { const s = c.getElementById(selected ?? ''); const f = (now / 1700 + i * 0.13) % 1; spark(e, s.length && s.isNode() && e.target().id() === s.id() ? 1 - f : f, 0.85) })
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [still, selected])

  return (
    <div className={`relative ${className}`}>
      {/* Cytoscape sets position: relative on its own container, so the sizing lives on a wrapper. */}
      <div className="absolute inset-0"><div ref={host} role="img" aria-label={label} className="h-full w-full" /></div>
      <canvas ref={over} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
    </div>
  )
})

export function GraphLegend() {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-[12.5px] text-mute">
      {GLYPH.map((s) => <span key={s.type} className="inline-flex items-center gap-1.5"><svg width="12" height="12" viewBox="0 0 14 14" aria-hidden><path d={s.d} fill={s.type === 'incident' ? '#f5f3f0' : 'none'} stroke="#c9c5bf" strokeWidth="1.4" /></svg>{s.label}</span>)}
      <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 bg-[#6a6a72]" />Observed</span>
      <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-signal" />Correlated</span>
      <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t-2 border-dotted border-amber" />Inferred</span>
      <span className="inline-flex items-center gap-1.5"><span className="size-2.5 bg-danger" />Confirmed malicious</span>
    </div>
  )
}

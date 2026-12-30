"""Investigation report as structured JSON and as PDF."""
import io
import json
from xml.sax.saxutils import escape

from sqlalchemy.orm import Session

from app.core.db import utcnow
from app.engines.prediction.engine import predict
from app.engines.provenance.engine import digest
from app.engines.reconstruction.engine import reconstruct
from app.models import EvidenceRecord, Indicator, Investigation, InvestigationReport
from app.repositories.context import IntelContext
from sqlalchemy import select

BASIS = {"verified": "Verified by this organisation", "third_party": "Claimed by a third party", "inference": "Derived by ThreatLens"}


def build(db: Session, inv: Investigation) -> InvestigationReport:
    ctx, r, ind = IntelContext(db, inv.org_id), inv.result, db.get(Indicator, inv.indicator_id)
    near = {ind.id} | {ctx.other(x, ind.id) for x in ctx.adjacent.get(ind.id, [])}
    tl, pr = reconstruct(ctx, near), predict(db, ctx, ind.id)
    evidence = db.scalars(select(EvidenceRecord).where(EvidenceRecord.org_id == inv.org_id, EvidenceRecord.indicator_id == ind.id).order_by(EvidenceRecord.observed_at)).all()

    def item(text, basis, ev=()):
        return {"text": text, "basis": basis, "evidence": list(ev)}

    risk, dis = r["risk"], r["disagreement"]
    sections = [
        ("Executive summary", [item(r["summary"], "inference")]),
        ("Submitted indicator", [item(f"{ind.type}: {ind.value}", "verified"), item(f"First seen {ind.first_seen:%d %b %Y}, last seen {ind.last_seen:%d %b %Y}." if ind.first_seen else "No dated sightings.", "third_party")]),
        ("Intelligence enrichment", [item(f"{p['name']}: {p['status'].replace('_', ' ')}, {p['findings']} findings, {p['links']} links.", "third_party") for p in r["providers"]] or [item("No external sources were enabled.", "verified")]),
        ("Threat classification", [item(dis["explanation"], "inference")] + [item(f"{v['source']}: {v['classification']}", "third_party", v["evidence"]) for v in dis["verdicts"]]),
        ("Associated indicators", [item(f"{ctx.indicators[ctx.other(x, ind.id)].value} ({x.type.replace('_', ' ')}, {x.status}, {x.confidence:.0%})", "third_party" if x.status == "observed" else "inference", ctx.codes(x.evidence_ids)[:3])
                                   for x in sorted(ctx.adjacent.get(ind.id, []), key=lambda x: -x.confidence)] or [item("None on record.", "inference")]),
        ("Relationship graph findings", [item(f"Path to {p['target']['value']} in {p['hops']} steps, combined confidence {p['confidence']:.0%}: " + " to ".join(n["value"][:44] for n in p["path"]), "inference", [e for s in p["steps"] for e in s["evidence"][:1]]) for p in r["paths_to_malicious"]] or [item("No path to confirmed malicious infrastructure.", "inference")]),
        ("Historical intelligence", [item(f"{o.observed_at:%d %b %Y}: {ctx.sources[o.source_id].name}. {o.summary}", "third_party", ctx.codes([o.evidence_id])) for o in ctx.observations.get(ind.id, [])] or [item("No observations.", "inference")]),
        ("Risk assessment", [item(f"{risk['score']:g} of 100 ({risk['category']}), model {risk['model_version']}. {risk['note']}", "inference")] + [item(f"{k.capitalize()}: {'no data' if d['score'] is None else format(d['score'], 'g')} (adds {d['contribution']:g} points)", "inference") for k, d in risk["dimensions"].items()]),
        ("Evidence provenance", [item(f"{e.code}, {e.source_name}, observed {e.observed_at:%d %b %Y}, SHA-256 {e.sha256[:20]}…", "third_party" if e.source_id else "verified", [e.code]) for e in evidence] or [item("No evidence records.", "inference")]),
        ("Possible attack patterns", [item(f"{t['technique']['id']} {t['technique']['name']}, suggested by: {t['title']}", "inference", t["evidence"]) for t in tl["timeline"] if t["technique"]] or [item("No events map to an attack technique.", "inference")]),
        ("Confidence and limitations", [item(f"Overall confidence {risk['confidence']:.0%}.", "inference"), *[item(m, "inference") for m in risk["missing_information"]], *[item(f"Possible, not observed: {s['title']} (estimated {s['probability']:.0%}).", "inference") for s in pr["scenarios"]], item(pr["disclaimer"], "inference")]),
        ("Recommended defensive checks", [item(f"{x['text']} {x['why']}", "inference", x["evidence"]) for x in r["recommendations"]]),
    ]
    content = json.loads(json.dumps({"title": f"Investigation report: {ind.value}", "indicator": {"type": ind.type, "value": ind.value}, "generated_at": utcnow().isoformat(), "investigation_id": str(inv.id), "synthetic": ind.synthetic,
                                     "basis_legend": BASIS, "sections": [{"number": n, "title": t, "items": i} for n, (t, i) in enumerate(sections, 1)]}, default=str))
    rep = InvestigationReport(org_id=inv.org_id, investigation_id=inv.id, content=content, sha256=digest(content))
    db.add(rep)
    db.flush()
    return rep


def pdf(rep: InvestigationReport) -> bytes:
    from reportlab.lib.colors import HexColor
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
    ink, dim, orange = HexColor("#171719"), HexColor("#5c5c60"), HexColor("#C23D0B")
    body = ParagraphStyle("b", fontName="Helvetica", fontSize=10, leading=14.5, textColor=ink, wordWrap="CJK", spaceAfter=1)
    meta = ParagraphStyle("m", parent=body, fontName="Courier", fontSize=7.5, leading=10, textColor=dim, spaceAfter=6)
    h1 = ParagraphStyle("h1", parent=body, fontName="Helvetica-Bold", fontSize=20, leading=24, spaceAfter=4)
    h2 = ParagraphStyle("h2", parent=body, fontName="Helvetica-Bold", fontSize=12.5, leading=16, spaceBefore=12, spaceAfter=5, textColor=orange, keepWithNext=1)
    c, buf = rep.content, io.BytesIO()

    def clean(t):  # Built-in PDF fonts are Latin-1 only.
        t = t.replace("→", "to").replace("“", '"').replace("”", '"').replace("…", "...").replace("×", "x")
        return escape(t.encode("latin-1", "replace").decode("latin-1"))

    def footer(canvas, doc):
        canvas.setFont("Courier", 7)
        canvas.setFillColor(dim)
        canvas.drawString(20 * mm, 11 * mm, f"ThreatLensByShar   SHA-256 {rep.sha256[:32]}")
        canvas.drawRightString(190 * mm, 11 * mm, f"Page {doc.page}")

    flow = [Paragraph("Investigation report", h1), Paragraph(clean(c["indicator"]["value"]), ParagraphStyle("v", parent=body, fontName="Courier-Bold", fontSize=11)), Paragraph(clean(f"Generated {c['generated_at'][:16].replace('T', ' ')} UTC"), meta)]
    if c["synthetic"]:
        flow.append(Paragraph("<b>Synthetic demonstration data.</b> Names and addresses are reserved for documentation and refer to no real party.", body))
    for s in c["sections"]:
        flow.append(Paragraph(f"{s['number']}. {clean(s['title'])}", h2))
        for i in s["items"]:
            flow += [Paragraph(clean(i["text"]), body), Paragraph(clean(c["basis_legend"][i["basis"]] + (f"   {', '.join(i['evidence'])}" if i["evidence"] else "")), meta)]
    flow.append(Spacer(1, 6 * mm))
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm, bottomMargin=20 * mm, title=c["title"], author="ThreatLensByShar").build(flow, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()

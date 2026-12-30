# Engines

How each result is produced. Weights and thresholds are constants in the code and carry a version number where scores are stored.

## Source disagreement

Each source's latest verdict gets a weight:

```
weight = source reliability × 0.5 ^ (age in days / 60)
```

Verdicts map to 0 (benign), 0.6 (suspicious) and 1 (malicious). The weighted mean gives the assessment: malicious from 0.8, suspicious from 0.35, otherwise benign. The weighted spread gives a conflict value from 0 to 1, which lowers confidence. Original verdicts are never overwritten.

## Relationship discovery

Two domains are compared on what they share. Each shared factor has a base strength:

| Factor | Strength |
|---|---|
| Certificate fingerprint | 0.80 |
| File delivery chain | 0.55 |
| Hosting address | 0.50 |
| Same threat report | 0.40 |
| Name server | 0.18 |
| Registrar | 0.15 |
| Naming pattern | 0.12 |

Certificate, address, report and name-server strength drops when many domains share the same thing, because sharing with one host means more than sharing with fifty. Factors combine as `1 − Π(1 − strength)`, and links below 0.35 are discarded.

A link is **correlated** when at least one of the first four factors supports it, and **inferred** when only weak ones do. Clusters use the Louvain method.

## Risk

| Dimension | Weight | Looks at |
|---|---|---|
| Reputation | 35% | Weighted source verdicts |
| Relationship | 20% | Risk of connected indicators, reduced by link confidence |
| Infrastructure | 20% | Age, impersonation, certificate and hosting traits |
| Behavioural | 15% | Events in the organisation's own telemetry |
| Historical | 10% | Past verdicts, trend and incident involvement |

A dimension without data is left out and its weight is shared by the rest. Confidence is separate from the score:

```
confidence = 0.35 coverage + 0.25 source count + 0.20 freshness + 0.20 agreement
```

If there is no verdict and little other data, the result is **undetermined** instead of a low score. The score is a weighted index, not a probability.

## Threat DNA

Traits fall into six groups: infrastructure, certificate, naming, classification, associations and behaviour. Similarity is the overlap divided by the union in each group, then weighted. Similar profiles can come from shared hosting or common tooling, so the interface states that this is not evidence of common ownership.

## Attack reconstruction

Events are ordered, never added. Two events are linked when they share an indicator, hit the same asset within 24 hours, or involve linked indicators within four days. Events close in time in the same incident get a weaker, inferred link. MITRE ATT&CK techniques are always labelled as inferred, and tactics with no recorded event are listed as gaps.

## Prediction

- **Trajectory.** Risk is recomputed at past dates, then a damped trend is projected for 7, 14 and 28 days with an 80% range. A backtest reports the average miss on the indicator's own past.
- **Infrastructure change.** A Poisson model on recent address changes in the cluster.
- **Next event.** What followed the same event type in past incidents, smoothed for small samples.
- **Related indicators.** Adamic-Adar link prediction on the graph.

## What-if simulation

Exposure of an asset combines, for every threatening indicator, the strongest evidence path between them, halved for each extra hop. Actions remove nodes or links, isolate assets or change an assumed verdict on a copy of the graph. Dating a block in the past also lists the recorded events it would have met, as an upper bound.

## Anomaly detection

An ensemble of Isolation Forest (30%), Local Outlier Factor (20%) and deviation from each account's own baseline (50%). It is fitted on the first half of the period and scored on the second. An anomaly is a reason to look, not proof of an attack.

## Copilot

1. Records about the indicator and its neighbours are ranked against the question with TF-IDF.
2. A language model writes claims from those records, or a rules composer does when no key is set.
3. Citations outside the retrieved set are removed. A claim left without support is marked as derived.

Record text is passed as untrusted data, and the model is told to ignore instructions inside it.

## Evidence

Each record's content is serialised in a canonical form and hashed with SHA-256. Opening a record recomputes the hash and compares it.

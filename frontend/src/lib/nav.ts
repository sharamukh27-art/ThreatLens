export interface Module { path: string; name: string; short: string; group: string; about: string; seed: number }
export const MODULES: Module[] = [
  { path: '/overview', name: 'Intelligence overview', short: 'Overview', group: 'Observe', about: 'The workspace at a glance.', seed: 1 },
  { path: '/graph', name: 'Threat graph', short: 'Threat graph', group: 'Observe', about: 'Every known entity and how it connects.', seed: 2 },
  { path: '/analytics', name: 'Intelligence analytics', short: 'Analytics', group: 'Observe', about: 'Verdicts, risk, sources and detection quality.', seed: 3 },
  { path: '/investigate', name: 'Threat investigation', short: 'Investigate', group: 'Investigate', about: 'Submit one indicator and follow the evidence.', seed: 4 },
  { path: '/dna', name: 'Threat DNA', short: 'Threat DNA', group: 'Investigate', about: 'Fingerprint an indicator and compare it with another.', seed: 5 },
  { path: '/reconstruction', name: 'Attack reconstruction', short: 'Reconstruction', group: 'Investigate', about: 'Recorded events in order, with the links between them.', seed: 6 },
  { path: '/time-machine', name: 'Threat time machine', short: 'Time machine', group: 'Investigate', about: 'See what was known on any past date.', seed: 7 },
  { path: '/predictions', name: 'Predictive intelligence', short: 'Predictions', group: 'Anticipate', about: 'What could happen next, and how sure the models are.', seed: 8 },
  { path: '/what-if', name: 'What-if simulator', short: 'What-if', group: 'Anticipate', about: 'Test a defence before you make it.', seed: 9 },
  { path: '/copilot', name: 'Intelligence copilot', short: 'Copilot', group: 'Operate', about: 'Ask about an investigation. Answers come only from recorded evidence.', seed: 10 },
  { path: '/evidence', name: 'Evidence vault', short: 'Evidence', group: 'Operate', about: 'Each record, its source and its integrity.', seed: 11 },
  { path: '/incidents', name: 'Incident management', short: 'Incidents', group: 'Operate', about: 'Cases, owners, notes and reports.', seed: 12 },
]
export const GROUPS = ['Observe', 'Investigate', 'Anticipate', 'Operate']

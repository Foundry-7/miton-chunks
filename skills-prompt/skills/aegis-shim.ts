// Local stand-in for Miton's @miton/aegis barrel (extracted Dec 2026).
// Only the surface @miton/skills actually imports is re-exported; the
// implementations live in ./aegis/ (pii.ts, scan.ts, multimodal.ts),
// copied verbatim from packages/aegis/src.
export { findPii, redactPii } from './aegis/pii';
export { detectInjection } from './aegis/scan';
export { scanMultiModalAttachment, type MultiModalFinding } from './aegis/multimodal';

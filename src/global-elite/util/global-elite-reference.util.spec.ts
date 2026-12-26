import {
  generateGlobalEliteApplicationReference,
  generateGlobalEliteDocumentReference,
  generateGlobalEliteProgressReportReference,
  generateGlobalEliteProjectReference,
  GLOBAL_ELITE_APPLICATION_REFERENCE_PATTERN,
  GLOBAL_ELITE_DOCUMENT_REFERENCE_PATTERN,
  GLOBAL_ELITE_PROGRESS_REPORT_REFERENCE_PATTERN,
  GLOBAL_ELITE_PROJECT_REFERENCE_PATTERN,
} from './global-elite-reference.util';

describe('Global Elite reference utilities', () => {
  it('generates pattern-conforming references with distinct GE prefixes', () => {
    expect(generateGlobalEliteProjectReference()).toMatch(GLOBAL_ELITE_PROJECT_REFERENCE_PATTERN);
    expect(generateGlobalEliteApplicationReference()).toMatch(GLOBAL_ELITE_APPLICATION_REFERENCE_PATTERN);
    expect(generateGlobalEliteDocumentReference()).toMatch(GLOBAL_ELITE_DOCUMENT_REFERENCE_PATTERN);
    expect(generateGlobalEliteProgressReportReference()).toMatch(GLOBAL_ELITE_PROGRESS_REPORT_REFERENCE_PATTERN);
  });

  it('never produces Phase 8 PJ/IA/FE prefixes or ambiguous characters', () => {
    const references = Array.from({ length: 20 }, () => generateGlobalEliteProjectReference());
    for (const reference of references) {
      expect(reference).toMatch(/^GEP[A-HJ-NP-Z2-9]{24}$/);
      expect(reference).not.toMatch(/^PJ/);
      expect(reference).not.toMatch(/[01IO]/);
    }
    expect(new Set(references).size).toBe(references.length);
  });
});
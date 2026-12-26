import {
  canTransitionGlobalEliteApplicationStatus,
  canTransitionGlobalEliteProjectStatus,
  GLOBAL_ELITE_MAX_INVESTMENT_MINOR,
  GLOBAL_ELITE_MIN_INVESTMENT_MINOR,
  GlobalEliteApplicationStatus,
  GlobalEliteProjectStatus,
} from './global-elite.enum';

describe('Global Elite enums', () => {
  it('exposes the stated $1,000–$100,000,000 USD application boundary', () => {
    expect(GLOBAL_ELITE_MIN_INVESTMENT_MINOR).toBe(100_000);
    expect(GLOBAL_ELITE_MAX_INVESTMENT_MINOR).toBe(10_000_000_000);
  });

  it('never lets APPROVED jump straight to OPEN_FOR_APPLICATIONS-less states', () => {
    // Draft cannot be approved directly: it must be reviewed first.
    expect(
      canTransitionGlobalEliteProjectStatus(
        GlobalEliteProjectStatus.Draft,
        GlobalEliteProjectStatus.Approved,
      ),
    ).toBe(false);
    // Approval does not open the project for applications automatically.
    expect(
      canTransitionGlobalEliteProjectStatus(
        GlobalEliteProjectStatus.Approved,
        GlobalEliteProjectStatus.OpenForApplications,
      ),
    ).toBe(true);
    expect(
      canTransitionGlobalEliteProjectStatus(
        GlobalEliteProjectStatus.Approved,
        GlobalEliteProjectStatus.InProgress,
      ),
    ).toBe(false);
  });

  it('treats COMPLETED and CANCELLED as terminal project states', () => {
    for (const target of Object.values(GlobalEliteProjectStatus)) {
      expect(canTransitionGlobalEliteProjectStatus(GlobalEliteProjectStatus.Completed, target)).toBe(false);
      expect(canTransitionGlobalEliteProjectStatus(GlobalEliteProjectStatus.Cancelled, target)).toBe(false);
    }
  });

  it('requires review before an application can be approved or rejected', () => {
    expect(
      canTransitionGlobalEliteApplicationStatus(
        GlobalEliteApplicationStatus.Submitted,
        GlobalEliteApplicationStatus.Approved,
      ),
    ).toBe(false);
    expect(
      canTransitionGlobalEliteApplicationStatus(
        GlobalEliteApplicationStatus.UnderReview,
        GlobalEliteApplicationStatus.Approved,
      ),
    ).toBe(true);
    expect(
      canTransitionGlobalEliteApplicationStatus(
        GlobalEliteApplicationStatus.UnderReview,
        GlobalEliteApplicationStatus.Rejected,
      ),
    ).toBe(true);
    // Decided applications are final.
    expect(
      canTransitionGlobalEliteApplicationStatus(
        GlobalEliteApplicationStatus.Approved,
        GlobalEliteApplicationStatus.Withdrawn,
      ),
    ).toBe(false);
    expect(
      canTransitionGlobalEliteApplicationStatus(
        GlobalEliteApplicationStatus.Rejected,
        GlobalEliteApplicationStatus.Approved,
      ),
    ).toBe(false);
  });
});
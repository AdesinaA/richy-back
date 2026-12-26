import { AdminBootstrapError, readAdminBootstrapConfig } from './admin-bootstrap.config';
import { AdminBootstrapService } from './admin-bootstrap.service';

const VALID_INPUT = {
  email: 'First.Admin@Example.com',
  password: 'Str0ng!Passw0rd#2026',
  firstName: 'Ada',
  lastName: 'Lovelace',
};

describe('AdminBootstrapService (F-4)', () => {
  const existingAdmin = { _id: '65b000000000000000000001', memberId: 'RKADMIN01', role: 'ADMIN' };

  const build = (options: { administrator?: unknown; createMember?: jest.Mock } = {}) => {
    const exec = jest.fn().mockResolvedValue(options.administrator ?? null);
    const lean = jest.fn().mockReturnValue({ exec });
    const select = jest.fn().mockReturnValue({ lean });
    const findOne = jest.fn().mockReturnValue({ select });
    const updateExec = jest.fn().mockResolvedValue({
      _id: 'new-id',
      memberId: 'RKNEWADMIN1',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    const findByIdAndUpdate = jest.fn().mockReturnValue({ exec: updateExec });
    const memberModel = { findOne, findByIdAndUpdate };

    const createMember =
      options.createMember ??
      jest.fn().mockResolvedValue({ _id: 'new-id', memberId: 'RKNEWADMIN1', email: 'first.admin@example.com' });
    const members = { createMember };
    const passwords = { hash: jest.fn().mockResolvedValue('argon2-hash') };
    const audit = { record: jest.fn(), recordFinancial: jest.fn().mockResolvedValue(null) };

    const service = new AdminBootstrapService(
      memberModel as never,
      members as never,
      passwords as never,
      audit as never,
    );
    return { service, memberModel, findOne, updateExec, createMember, passwords, audit };
  };

  it('creates the first administrator as an active, verified SUPER_ADMIN', async () => {
    const { service, createMember, passwords, audit, updateExec } = build();

    const result = await service.bootstrap(VALID_INPUT);

    expect(passwords.hash).toHaveBeenCalledWith(VALID_INPUT.password);
    expect(createMember).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'first.admin@example.com',
        passwordHash: 'argon2-hash',
        firstName: 'Ada',
        lastName: 'Lovelace',
      }),
    );
    expect(updateExec).toHaveBeenCalled();
    expect(result).toEqual({ memberId: 'RKNEWADMIN1', email: 'first.admin@example.com' });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'admin.bootstrap.completed', outcome: 'success' }),
    );
  });

  it('writes a persisted audit event without any credential material', async () => {
    const { service, audit } = build();

    await service.bootstrap(VALID_INPUT);

    const [event] = audit.recordFinancial.mock.calls[0];
    expect(event).toMatchObject({
      module: 'auth',
      entityType: 'MEMBER',
      entityReference: 'RKNEWADMIN1',
      eventType: 'admin.bootstrapped',
      outcome: 'success',
      actorService: 'richkris-bootstrap-admin',
      newState: { role: 'SUPER_ADMIN', status: 'ACTIVE', emailVerified: true },
    });
    const serialised = JSON.stringify([event, ...audit.record.mock.calls]);
    expect(serialised).not.toContain(VALID_INPUT.password);
    expect(serialised).not.toContain('argon2-hash');
  });

  it('refuses a second bootstrap when an administrator already exists', async () => {
    const { service, createMember, passwords, audit } = build({ administrator: existingAdmin });

    await expect(service.bootstrap(VALID_INPUT)).rejects.toMatchObject({
      name: 'AdminBootstrapError',
      code: 'ADMIN_ALREADY_EXISTS',
    });
    expect(passwords.hash).not.toHaveBeenCalled();
    expect(createMember).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'admin.bootstrap.refused', outcome: 'failure' }),
    );
  });

  it('detects an existing SUPER_ADMIN by role query', async () => {
    const { service, findOne } = build({ administrator: { ...existingAdmin, role: 'SUPER_ADMIN' } });

    await expect(service.bootstrap(VALID_INPUT)).rejects.toMatchObject({ code: 'ADMIN_ALREADY_EXISTS' });
    expect(findOne).toHaveBeenCalledWith({ role: { $in: ['SUPER_ADMIN', 'ADMIN'] } });
  });

  it.each([
    ['an invalid email', { ...VALID_INPUT, email: 'not-an-email' }],
    ['an empty email', { ...VALID_INPUT, email: '  ' }],
    ['a weak password', { ...VALID_INPUT, password: 'weakpassword' }],
    ['a short password', { ...VALID_INPUT, password: 'Ab1!short' }],
    ['a missing first name', { ...VALID_INPUT, firstName: '' }],
    ['a missing last name', { ...VALID_INPUT, lastName: '   ' }],
  ])('rejects %s without touching the database', async (_label, input) => {
    const { service, passwords, createMember, findOne } = build();

    await expect(service.bootstrap(input)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(passwords.hash).not.toHaveBeenCalled();
    expect(findOne).not.toHaveBeenCalled();
    expect(createMember).not.toHaveBeenCalled();
  });

  it('maps a member-creation failure to a safe bootstrap error', async () => {
    const createMember = jest.fn().mockRejectedValue(new Error('duplicate key email=first.admin@example.com'));
    const { service, audit } = build({ createMember });

    await expect(service.bootstrap(VALID_INPUT)).rejects.toMatchObject({
      name: 'AdminBootstrapError',
      code: 'BOOTSTRAP_FAILED',
      message: 'The administrator account could not be created',
    });
    expect(audit.recordFinancial).not.toHaveBeenCalled();
  });
});

describe('readAdminBootstrapConfig (F-4)', () => {
  const full = {
    RK_BOOTSTRAP_ADMIN_EMAIL: ' admin@example.com ',
    RK_BOOTSTRAP_ADMIN_PASSWORD: 'Str0ng!Passw0rd#2026',
    RK_BOOTSTRAP_ADMIN_FIRST_NAME: 'Ada',
    RK_BOOTSTRAP_ADMIN_LAST_NAME: 'Lovelace',
  };

  it('reads the operator-supplied values from the environment only', () => {
    const config = readAdminBootstrapConfig(full as NodeJS.ProcessEnv);
    expect(config).toEqual({
      email: 'admin@example.com',
      password: 'Str0ng!Passw0rd#2026',
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
  });

  it('fails with INVALID_CONFIGURATION when values are missing, naming variables only', () => {
    let error: AdminBootstrapError | undefined;
    try {
      readAdminBootstrapConfig({ RK_BOOTSTRAP_ADMIN_EMAIL: 'admin@example.com' } as NodeJS.ProcessEnv);
    } catch (caught) {
      error = caught as AdminBootstrapError;
    }
    expect(error).toBeInstanceOf(AdminBootstrapError);
    expect(error?.code).toBe('INVALID_CONFIGURATION');
    expect(error?.message).toContain('RK_BOOTSTRAP_ADMIN_PASSWORD');
    expect(error?.message).toContain('RK_BOOTSTRAP_ADMIN_FIRST_NAME');
    expect(error?.message).toContain('RK_BOOTSTRAP_ADMIN_LAST_NAME');
    expect(error?.message).not.toContain('admin@example.com');
  });
});
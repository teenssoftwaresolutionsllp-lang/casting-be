import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

describe('AuthService password login', () => {
  it('preserves the existing token-and-user password login response', async () => {
    const repository = {
      findByMobile: jest.fn().mockResolvedValue({
        id: 'existing-user',
        email: 'user@example.com',
        username: 'existing',
        fullName: 'Existing User',
        mobile: '919876543210',
        password: await bcrypt.hash('valid-password', 4),
        role: 'artist',
        profilePhoto: null,
        trkCode: 'TRK260001',
      }),
    };
    const jwt = { signAsync: jest.fn().mockResolvedValue('existing-token') };
    const service = new AuthService(
      repository as any,
      jwt as any,
      {} as any,
      { sendTextEmail: jest.fn() } as any,
    );

    await expect(
      service.login({
        identifier: '919876543210',
        password: 'valid-password',
      }),
    ).resolves.toMatchObject({
      token: 'existing-token',
      user: { id: 'existing-user', username: 'existing' },
    });
  });

  it('rejects OTP-only accounts that have no password hash', async () => {
    const repository = {
      findByMobile: jest.fn().mockResolvedValue({
        id: 'phone-user',
        password: null,
      }),
    };
    const service = new AuthService(
      repository as any,
      {} as any,
      {} as any,
      { sendTextEmail: jest.fn() } as any,
    );

    await expect(
      service.login({ identifier: '919876543210', password: 'anything' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('does not issue a token to a banned account', async () => {
    const repository = {
      findByMobile: jest.fn().mockResolvedValue({
        id: 'banned-user',
        password: await bcrypt.hash('valid-password', 4),
        accountStatus: 'banned',
      }),
    };
    const jwt = { signAsync: jest.fn() };
    const service = new AuthService(
      repository as any,
      jwt as any,
      {} as any,
      { sendTextEmail: jest.fn() } as any,
    );

    await expect(
      service.login({
        identifier: '919876543210',
        password: 'valid-password',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('blocks login for actively suspended accounts and restores expired suspensions', async () => {
    const passwordHash = await bcrypt.hash('valid-password', 4);
    const repository = {
      findByMobile: jest.fn().mockResolvedValue({
        id: 'suspended-user',
        password: passwordHash,
        accountStatus: 'suspended',
        suspendedUntil: new Date(Date.now() + 60 * 60 * 1000),
      }),
      update: jest.fn().mockResolvedValue({}),
    };
    const jwt = { signAsync: jest.fn().mockResolvedValue('restored-token') };
    const service = new AuthService(
      repository as any,
      jwt as any,
      {} as any,
      { sendTextEmail: jest.fn() } as any,
    );

    await expect(
      service.login({ identifier: '919876543210', password: 'valid-password' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(jwt.signAsync).not.toHaveBeenCalled();

    repository.findByMobile.mockResolvedValue({
      id: 'expired-suspension-user',
      email: 'restored@example.com',
      username: 'restored',
      fullName: 'Restored User',
      mobile: '919876543210',
      password: passwordHash,
      role: 'artist',
      accountStatus: 'suspended',
      suspendedUntil: new Date(Date.now() - 60 * 1000),
    });

    await expect(
      service.login({ identifier: '919876543210', password: 'valid-password' }),
    ).resolves.toMatchObject({ token: 'restored-token' });
    expect(repository.update).toHaveBeenCalledWith('expired-suspension-user', {
      accountStatus: 'active',
      suspendedUntil: null,
      statusReason: null,
    });
  });
});

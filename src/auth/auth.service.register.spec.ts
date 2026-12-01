import { AuthService } from './auth.service';

describe('AuthService registration', () => {
  it('creates an account without an email address', async () => {
    const userRepository = {
      findByUsername: jest.fn().mockResolvedValue(null),
      findByMobile: jest.fn().mockResolvedValue(null),
      findByEmail: jest.fn(),
      generateTrkCode: jest.fn().mockResolvedValue('TRK260001'),
      createWithTerms: jest.fn().mockImplementation(async (user) => ({
        id: 'new-user',
        ...user,
      })),
    };
    const jwtService = { signAsync: jest.fn().mockResolvedValue('token') };
    const service = new AuthService(
      userRepository as any,
      jwtService as any,
      {} as any,
      { sendTextEmail: jest.fn() } as any,
    );

    await expect(
      service.register({
        username: 'jane_doe',
        password: 'Password123!',
        role: 'artist',
        termsAccepted: true,
        mobile: '9876543210',
        age: 28,
        gender: 'Female',
      }),
    ).resolves.toMatchObject({
      token: 'token',
      user: { id: 'new-user', email: null },
    });

    expect(userRepository.findByEmail).not.toHaveBeenCalled();
    expect(userRepository.createWithTerms).toHaveBeenCalledWith(
      expect.objectContaining({
        email: null,
        profileModerationStatus: 'approved',
      }),
      '1.0',
    );
    expect(jwtService.signAsync).toHaveBeenCalledWith(
      expect.objectContaining({ email: '' }),
    );
  });

  it('allows legacy signup without claiming Terms acceptance', async () => {
    const userRepository = {
      findByUsername: jest.fn().mockResolvedValue(null),
      findByMobile: jest.fn().mockResolvedValue(null),
      findByEmail: jest.fn(),
      generateTrkCode: jest.fn().mockResolvedValue('TRK260002'),
      createWithTerms: jest.fn().mockImplementation(async (user) => ({
        id: 'legacy-user',
        ...user,
      })),
    };
    const jwtService = { signAsync: jest.fn().mockResolvedValue('token') };
    const service = new AuthService(
      userRepository as any,
      jwtService as any,
      {} as any,
      { sendTextEmail: jest.fn() } as any,
    );

    await expect(
      service.register({
        username: 'legacy_user',
        password: 'Password123!',
        role: 'artist',
        mobile: '9876543211',
        age: 28,
        gender: 'Female',
      }),
    ).resolves.toMatchObject({ token: 'token' });

    expect(userRepository.createWithTerms).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'legacy_user' }),
      null,
    );
  });
});

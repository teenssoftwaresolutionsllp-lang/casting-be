import { UnauthorizedException } from '@nestjs/common';
import { FirebaseService } from './firebase.service';

describe('FirebaseService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
    delete process.env.FIREBASE_PRIVATE_KEY;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.ENABLE_TEST_MODE;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('does not crash on module init when Firebase credentials are missing', () => {
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH = 'non-existent-firebase.json';
    const service = new FirebaseService();

    expect(() => service.onModuleInit()).not.toThrow();
  });

  it('throws UnauthorizedException instead of crashing when verifying a token without credentials', async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH = 'non-existent-firebase.json';
    const service = new FirebaseService();
    service.onModuleInit();

    await expect(service.verifyIdToken('fake-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});

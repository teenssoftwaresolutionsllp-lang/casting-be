import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterDto } from './register.dto';

describe('RegisterDto', () => {
  it.each([undefined, '', '   '])(
    'accepts an omitted or blank email (%s)',
    async (email) => {
      const dto = plainToInstance(RegisterDto, {
        username: 'jane_doe',
        password: 'Password123!',
        termsAccepted: true,
        role: 'artist',
        mobile: '9876543210',
        age: 28,
        gender: 'Female',
        ...(email === undefined ? {} : { email }),
      });

      await expect(validate(dto)).resolves.toHaveLength(0);
    },
  );

  it('accepts a legacy signup request without Terms fields', async () => {
    const dto = plainToInstance(RegisterDto, {
      username: 'jane_doe',
      password: 'Password123!',
      role: 'artist',
      mobile: '9876543210',
      age: 28,
      gender: 'Female',
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('accepts a string true from clients that serialize booleans as strings', async () => {
    const dto = plainToInstance(RegisterDto, {
      username: 'jane_doe',
      password: 'Password123!',
      termsAccepted: 'true',
      role: 'artist',
      mobile: '9876543210',
      age: 28,
      gender: 'Female',
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
    expect(dto.termsAccepted).toBe(true);
  });

  it.each([false, 'false'])(
    'rejects invalid explicit Terms acceptance: %s',
    async (termsAccepted) => {
      const dto = plainToInstance(RegisterDto, {
        username: 'jane_doe',
        password: 'Password123!',
        termsAccepted,
        role: 'artist',
        mobile: '9876543210',
        age: 28,
        gender: 'Female',
      });

      await expect(validate(dto)).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ property: 'termsAccepted' }),
        ]),
      );
    },
  );
});

import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UserRepository } from '../users/user.repository';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { FirebaseService } from './firebase.service';
import { EmailService } from '../notifications/email.service';
import { screenUgcText } from '../moderation/content-screening';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';

@Injectable()
export class AuthService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly jwtService: JwtService,
    private readonly firebaseService: FirebaseService,
    private readonly emailService: EmailService,
  ) {}

  async register(dto: RegisterDto) {
    const termsVersion =
      dto.termsAccepted === undefined
        ? null
        : this.requireTermsAcceptance(dto.termsAccepted, dto.termsVersion);
    const email = dto.email?.trim() || null;
    if (email) {
      const existing = await this.userRepository.findByEmail(email);
      if (existing) {
        throw new BadRequestException(
          'A user with this email address already exists.',
        );
      }
    }

    const existingUsername = await this.userRepository.findByUsername(
      dto.username,
    );
    if (existingUsername) {
      throw new BadRequestException(
        'A user with this username already exists.',
      );
    }

    if (dto.mobile) {
      const existingMobile = await this.userRepository.findByMobile(dto.mobile);
      if (existingMobile) {
        throw new BadRequestException(
          'A user with this mobile number already exists.',
        );
      }
    }

    const hashedPassword = await bcrypt.hash(dto.password, 10);

    // Generate unique TRK code (e.g., TRK260001)
    const trkCode = await this.userRepository.generateTrkCode();

    // Construct user DB record
    const screening = screenUgcText(
      dto.username,
      dto.fullName,
      dto.stageName,
      dto.bio,
    );
    const user = await this.userRepository.createWithTerms({
      username: dto.username,
      email,
      password: hashedPassword,
      fullName: dto.fullName || dto.username,
      role: dto.role,
      mobile: dto.mobile,
      age: dto.age,
      stageName: dto.stageName,
      dob: dto.dob,
      gender: dto.gender,
      country: dto.country,
      state: dto.state,
      city: dto.city,
      profilePhoto: dto.profilePhoto,
      trkCode,

      // Artist-specific specs
      category: dto.category,
      experience: dto.experience,
      skills: dto.skills,
      languages: dto.languages,
      preferredLanguage: dto.preferredLanguage,
      qualification: dto.qualification,
      institute: dto.institute,
      occupation: dto.occupation,
      availableFor: dto.availableFor,
      union: dto.union,
      relocate: dto.relocate,

      // Physical specs
      height: dto.height,
      weight: dto.weight,
      bodyType: dto.bodyType,
      skinTone: dto.skinTone,
      hairColor: dto.hairColor,
      eyeColor: dto.eyeColor,
      preferredRole: dto.preferredRole,
      travelAvailability: dto.travelAvailability,
      nightShoots: dto.nightShoots,

      // Portfolio
      headshot: dto.headshot,
      fullBody: dto.fullBody,
      introVideo: dto.introVideo,
      previousWork: dto.previousWork,
      instagram: dto.instagram,
      youtube: dto.youtube,
      imdb: dto.imdb,
      website: dto.website,
      resume: dto.resume,
      awards: dto.awards,
      bio: dto.bio,
      profileModerationStatus: 'pending',
    }, termsVersion, ...(screening.flagged ? [screening.reason] : []));

    const token = await this.generateToken(
      user.id,
      user.email || '',
      user.role,
    );

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        mobile: user.mobile,
        age: user.age,
        gender: user.gender,
        role: user.role,
        profilePhoto: user.profilePhoto,
        trkCode: user.trkCode,
      },
    };
  }

  async login(dto: LoginDto) {
    const { identifier, password } = dto;
    let user: any = null;

    // Determine the identifier type and find the user
    if (identifier.includes('@')) {
      // Looks like an email
      user = await this.userRepository.findByEmail(identifier);
    } else if (identifier.toUpperCase().startsWith('TRK')) {
      // Looks like a TRK code
      user = await this.userRepository.findByTrkCode(identifier.toUpperCase());
    } else {
      // Treat as mobile number
      user = await this.userRepository.findByMobile(identifier);
    }

    if (!user) {
      throw new UnauthorizedException(
        'Invalid credentials. No account found with the provided identifier.',
      );
    }

    if (typeof user.password !== 'string' || !user.password) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      throw new UnauthorizedException(
        'Invalid credentials. Password does not match.',
      );
    }
    await this.assertAccountActive(user);

    const token = await this.generateToken(
      user.id,
      user.email || '',
      user.role,
    );

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        mobile: user.mobile,
        age: user.age,
        gender: user.gender,
        role: user.role,
        profilePhoto: user.profilePhoto,
        trkCode: user.trkCode,
      },
    };
  }

  async googleLogin(dto: GoogleLoginDto) {
    const decoded = await this.firebaseService.verifyIdToken(dto.idToken);
    const email = decoded.email;
    if (!email) {
      throw new BadRequestException(
        'Google account does not have an associated email address.',
      );
    }

    let user = await this.userRepository.findByEmail(email);

    if (!user) {
      const termsVersion = this.requireTermsAcceptance(
        dto.termsAccepted,
        dto.termsVersion,
      );
      // Generate TRK code for new Google users too
      const trkCode = await this.userRepository.generateTrkCode();
      const randomPassword = await bcrypt.hash(crypto.randomUUID(), 10);
      const fullName = decoded.name || email.split('@')[0] || 'Google User';
      const screening = screenUgcText(fullName);
      user = await this.userRepository.createWithTerms({
        email,
        password: randomPassword,
        fullName,
        profilePhoto: decoded.picture || null,
        role: 'artist',
        trkCode,
        profileModerationStatus: 'pending',
      }, termsVersion, ...(screening.flagged ? [screening.reason] : []));
    }
    await this.assertAccountActive(user);

    const token = await this.generateToken(
      user.id,
      user.email || '',
      user.role,
    );

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        mobile: user.mobile,
        age: user.age,
        gender: user.gender,
        role: user.role,
        profilePhoto: user.profilePhoto,
        trkCode: user.trkCode,
      },
      message: 'Google login successful',
    };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const message =
      'If an account exists for that email, a password reset link has been sent.';
    const apiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.RESEND_FROM_EMAIL;
    const publicBaseUrl = process.env.BACKEND_URL?.replace(/\/+$/, '');
    const oneLinkUrl =
      process.env.PASSWORD_RESET_ONELINK_URL ||
      'https://treeko.onelink.me/CEaN';
    const devMode =
      process.env.PASSWORD_RESET_DEV_MODE === 'true' &&
      process.env.NODE_ENV === 'development';
    if (!devMode && (!apiKey || !fromEmail || !publicBaseUrl)) {
      throw new ServiceUnavailableException(
        'Password reset email is not configured.',
      );
    }

    const user = await this.userRepository.findByEmail(dto.email);
    if (!user) {
      return { message };
    }

    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    await this.userRepository.setPasswordResetToken(
      user.id,
      tokenHash,
      new Date(Date.now() + 30 * 60 * 1000),
    );

    if (devMode) {
      return { message, resetToken: token };
    }

    try {
      const browserResetUrl = new URL(
        `/auth/reset-password?token=${encodeURIComponent(token)}`,
        `${publicBaseUrl}/`,
      ).toString();
      const resetUrl = new URL(oneLinkUrl);
      resetUrl.searchParams.set('token', token);
      resetUrl.searchParams.set('deep_link_value', 'reset-password');
      resetUrl.searchParams.set('deep_link_sub1', token);
      resetUrl.searchParams.set(
        'af_dp',
        `treeko://forgotPassword?token=${encodeURIComponent(token)}`,
      );
      resetUrl.searchParams.set('af_web_dp', browserResetUrl);

      await this.emailService.sendTextEmail(
        [user.email || dto.email],
        'Reset your Casting account password',
        `Use this link to reset your password. It expires in 30 minutes:\n\n${resetUrl.toString()}\n\nIf you did not request this, you can ignore this email.`,
      );
    } catch {
      await this.userRepository.clearPasswordResetToken(user.id, tokenHash);
      throw new ServiceUnavailableException(
        'Unable to send the password reset email.',
      );
    }

    return { message };
  }

  async resetPassword(dto: ResetPasswordDto) {
    if (typeof dto.token !== 'string' || !dto.token) {
      throw new BadRequestException('A password reset token is required.');
    }

    const tokenHash = crypto
      .createHash('sha256')
      .update(dto.token)
      .digest('hex');
    const hashedPassword = await bcrypt.hash(dto.password, 10);
    const updated = await this.userRepository.resetPasswordWithToken(
      tokenHash,
      hashedPassword,
    );
    if (!updated) {
      throw new BadRequestException(
        'The password reset token is invalid or expired.',
      );
    }

    return { message: 'Password successfully reset.' };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    if (dto.newPassword !== dto.confirmNewPassword) {
      throw new BadRequestException(
        'New password and confirmation do not match.',
      );
    }

    const user = await this.userRepository.findById(userId);
    if (!user) {
      throw new UnauthorizedException('User account could not be verified.');
    }

    if (typeof user.password !== 'string' || !user.password) {
      throw new UnauthorizedException('The current password is incorrect.');
    }

    const passwordMatches = await bcrypt.compare(
      dto.oldPassword,
      user.password,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('The current password is incorrect.');
    }

    const hashedPassword = await bcrypt.hash(dto.newPassword, 10);
    await this.userRepository.update(userId, { password: hashedPassword });

    return { message: 'Password successfully changed.' };
  }

  async deleteAccount(userId: string) {
    const deleted = await this.userRepository.deleteById(userId);
    if (!deleted) {
      throw new UnauthorizedException(
        'The authenticated account no longer exists.',
      );
    }

    return { message: 'Account and associated data successfully deleted.' };
  }

  getTermsInfo() {
    return {
      required: true,
      version: this.currentTermsVersion(),
      termsUrl: process.env.TERMS_URL || null,
    };
  }

  async acceptCurrentTerms(
    userId: string,
    accepted: boolean,
    version?: string,
  ) {
    this.requireTermsAcceptance(accepted, version);
    const acceptance = await this.userRepository.recordTermsAcceptance(
      userId,
      this.currentTermsVersion(),
    );
    return {
      accepted: acceptance.accepted,
      termsVersion: acceptance.termsVersion,
      acceptedAt: acceptance.acceptedAt,
    };
  }

  async getTermsStatus(userId: string) {
    const currentVersion = this.currentTermsVersion();
    const acceptance = await this.userRepository.getTermsAcceptance(
      userId,
      currentVersion,
    );
    return {
      accepted: Boolean(acceptance),
      termsVersion: currentVersion,
      acceptedAt: acceptance?.acceptedAt ?? null,
    };
  }

  private requireTermsAcceptance(
    accepted: boolean | undefined,
    version?: string,
  ) {
    if (accepted !== true) {
      throw new BadRequestException(
        'You must accept the Terms of Use to create an account.',
      );
    }
    const currentVersion = this.currentTermsVersion();
    if (version && version !== currentVersion) {
      throw new BadRequestException(
        'The Terms of Use have changed. Review and accept the current version.',
      );
    }
    return currentVersion;
  }

  private async assertAccountActive(user: {
    id?: string;
    accountStatus?: string;
    suspendedUntil?: Date | string | null;
  }) {
    if (user.accountStatus === 'banned') {
      throw new ForbiddenException('This account has been banned.');
    }
    const suspendedUntil = user.suspendedUntil
      ? new Date(user.suspendedUntil)
      : null;
    if (
      user.accountStatus === 'suspended' &&
      (!suspendedUntil || suspendedUntil > new Date())
    ) {
      throw new ForbiddenException('This account is temporarily suspended.');
    }
    if (
      user.accountStatus === 'suspended' &&
      suspendedUntil &&
      suspendedUntil <= new Date() &&
      user.id &&
      typeof this.userRepository.update === 'function'
    ) {
      await this.userRepository.update(user.id, {
        accountStatus: 'active',
        suspendedUntil: null,
        statusReason: null,
      });
    }
  }

  private currentTermsVersion() {
    return process.env.TERMS_VERSION?.trim() || '1.0';
  }

  private async generateToken(
    userId: string,
    email: string,
    role: string,
  ): Promise<string> {
    const payload = { sub: userId, email, role };
    return this.jwtService.signAsync(payload);
  }
}

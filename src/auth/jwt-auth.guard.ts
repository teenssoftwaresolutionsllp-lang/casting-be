import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  Inject,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, lte } from 'drizzle-orm';
import { DRIZZLE_DB } from '../db/db.module';
import * as schema from '../db/schema';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @Inject(DRIZZLE_DB)
    private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractTokenFromHeader(request);
    
    if (!token) {
      throw new UnauthorizedException('Authentication token is missing.');
    }

    let payload: Record<string, unknown>;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired authentication token.');
    }
    if (typeof payload.sub !== 'string' || !this.isUuid(payload.sub)) {
      throw new UnauthorizedException('Invalid authentication token subject.');
    }

    const [user] = await this.db
      .select({
        accountStatus: schema.users.accountStatus,
        suspendedUntil: schema.users.suspendedUntil,
      })
      .from(schema.users)
      .where(eq(schema.users.id, payload.sub))
      .limit(1);
    if (!user) {
      throw new UnauthorizedException('The user account no longer exists.');
    }
    if (user.accountStatus === 'banned') {
      throw new ForbiddenException('This account has been banned.');
    }
    if (
      user.accountStatus === 'suspended' &&
      (!user.suspendedUntil || user.suspendedUntil > new Date())
    ) {
      throw new ForbiddenException('This account is temporarily suspended.');
    }
    if (
      user.accountStatus === 'suspended' &&
      user.suspendedUntil &&
      user.suspendedUntil <= new Date()
    ) {
      await this.db
        .update(schema.users)
        .set({
          accountStatus: 'active',
          suspendedUntil: null,
          statusReason: null,
        })
        .where(
          and(
            eq(schema.users.id, payload.sub),
            eq(schema.users.accountStatus, 'suspended'),
            lte(schema.users.suspendedUntil, new Date()),
          ),
        );
    }
    request['user'] = payload;
    return true;
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }

  private isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  }
}

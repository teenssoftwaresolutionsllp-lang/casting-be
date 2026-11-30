import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateReportStatusDto {
  @ApiProperty({ enum: ['reviewing', 'dismissed'] })
  @IsIn(['reviewing', 'dismissed'])
  status: 'reviewing' | 'dismissed';

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ReviewContentDto {
  @ApiProperty({ enum: ['approve', 'remove'] })
  @IsIn(['approve', 'remove'])
  action: 'approve' | 'remove';

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  reportId?: string;
}

export class UserModerationActionDto {
  @ApiProperty({ enum: ['warn', 'suspend', 'ban', 'restore'] })
  @IsIn(['warn', 'suspend', 'ban', 'restore'])
  action: 'warn' | 'suspend' | 'ban' | 'restore';

  @ApiProperty({ maxLength: 1000 })
  @IsString()
  @MaxLength(1000)
  reason: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 365 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  durationDays?: number;
}

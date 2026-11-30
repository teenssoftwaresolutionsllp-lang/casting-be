import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import type { ReportTargetType } from '../moderation.repository';

const reportTargetTypes: ReportTargetType[] = [
  'video',
  'comment',
  'story',
  'story_reply',
  'profile',
  'message',
];

export class CreateReportDto {
  @ApiProperty({ enum: reportTargetTypes })
  @IsIn(reportTargetTypes)
  targetType: ReportTargetType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  targetId: string;

  @ApiProperty({
    enum: [
      'harassment_bullying',
      'hate_speech',
      'sexual_content',
      'violence',
      'spam',
      'impersonation',
      'other',
    ],
  })
  @IsIn([
    'harassment_bullying',
    'hate_speech',
    'sexual_content',
    'violence',
    'spam',
    'impersonation',
    'other',
  ])
  reason: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @MinLength(1)
  description?: string;
}

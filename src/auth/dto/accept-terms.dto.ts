import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Equals, IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class AcceptTermsDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  @Equals(true)
  termsAccepted: boolean;

  @ApiPropertyOptional({ example: '1.0' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  termsVersion?: string;
}

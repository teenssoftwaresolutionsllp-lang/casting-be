import { ApiProperty } from '@nestjs/swagger';
import {
  Equals,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class GoogleLoginDto {
  @ApiProperty({
    description: 'Firebase ID token obtained from Google Sign-In on client',
    example: 'eyJhbGciOiJSUzI1NiIsImtpZCI6Ij...',
  })
  @IsNotEmpty()
  @IsString()
  idToken: string;

  @ApiProperty({
    required: false,
    example: true,
    description:
      'Required and true only when this Google identity creates a new account.',
  })
  @IsOptional()
  @IsBoolean()
  @Equals(true)
  termsAccepted?: boolean;

  @ApiProperty({ required: false, example: '1.0' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  termsVersion?: string;
}

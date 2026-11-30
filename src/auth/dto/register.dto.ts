import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsIn,
  IsNumber,
  IsArray,
  MinLength,
  IsInt,
  Min,
  Max,
  IsBoolean,
  Equals,
  MaxLength,
} from 'class-validator';
import { USER_ROLES } from '../../users/user-roles';

export class RegisterDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'Newer clients must send true. Omitted values are accepted for older app versions.',
  })
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  @Equals(true)
  termsAccepted?: boolean;

  @ApiPropertyOptional({ example: '1.0' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  termsVersion?: string;

  @ApiProperty({ example: 'jane_doe', description: 'Unique username' })
  @IsString()
  @IsNotEmpty()
  username: string;

  @ApiPropertyOptional({
    example: 'user@example.com',
    description: 'User email address',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({
    example: 'Password123!',
    description: 'Strong password (min 6 chars)',
  })
  @IsString()
  @MinLength(6)
  @IsNotEmpty()
  password: string;

  @ApiPropertyOptional({
    example: 'Jane Doe',
    description: 'User full name; defaults to username when omitted',
  })
  @IsString()
  @IsOptional()
  fullName?: string;

  @ApiProperty({
    example: 'artist',
    enum: USER_ROLES,
    description: 'Account role type',
  })
  @IsIn(USER_ROLES)
  @IsNotEmpty()
  role: string;

  @ApiProperty({
    example: '+91 9876543210',
    description: 'Contact phone number',
  })
  @IsString()
  @IsNotEmpty()
  mobile: string;

  @ApiProperty({ example: 28, description: 'Age in years' })
  @IsInt()
  @Min(1)
  @Max(120)
  age: number;

  @ApiPropertyOptional({
    example: 'Jane Austen',
    description: 'Artist stage name',
  })
  @IsString()
  @IsOptional()
  stageName?: string;

  @ApiPropertyOptional({ example: '1998-05-15', description: 'Date of birth' })
  @IsString()
  @IsOptional()
  dob?: string;

  @ApiProperty({
    example: 'Female',
    enum: ['Male', 'Female', 'Other', 'Prefer not to say'],
    description: 'Gender identity',
  })
  @IsString()
  @IsNotEmpty()
  gender: string;

  @ApiPropertyOptional({ example: 'India', description: 'Country location' })
  @IsString()
  @IsOptional()
  country?: string;

  @ApiPropertyOptional({
    example: 'Maharashtra',
    description: 'State location',
  })
  @IsString()
  @IsOptional()
  state?: string;

  @ApiPropertyOptional({ example: 'Mumbai', description: 'City location' })
  @IsString()
  @IsOptional()
  city?: string;

  @ApiPropertyOptional({
    example: 'general/avatar.jpg',
    description: 'Profile image S3 key or URL',
  })
  @IsString()
  @IsOptional()
  profilePhoto?: string;

  // Professional Specs (Artist role)
  @ApiPropertyOptional({
    example: 'Actor',
    description: 'Artist talent category',
  })
  @IsString()
  @IsOptional()
  category?: string;

  @ApiPropertyOptional({
    example: '3-5 Years',
    description: 'Years of professional experience',
  })
  @IsString()
  @IsOptional()
  experience?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['Acting', 'Screenwriting'],
    description: 'Specialized skills and crafts',
  })
  @IsArray()
  @IsOptional()
  skills?: string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['Hindi', 'English'],
    description: 'Languages spoken',
  })
  @IsArray()
  @IsOptional()
  languages?: string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['Hindi'],
    description: 'Languages willing to perform in',
  })
  @IsArray()
  @IsOptional()
  preferredLanguage?: string[];

  @ApiPropertyOptional({
    example: 'Graduate',
    description: 'Highest education level',
  })
  @IsString()
  @IsOptional()
  qualification?: string;

  @ApiPropertyOptional({
    example: 'National School of Drama',
    description: 'Acting academy or institute name',
  })
  @IsString()
  @IsOptional()
  institute?: string;

  @ApiPropertyOptional({
    example: 'Full-Time Artist',
    description: 'Current occupation',
  })
  @IsString()
  @IsOptional()
  occupation?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['Movies', 'Web Series'],
    description: 'Types of projects available for',
  })
  @IsArray()
  @IsOptional()
  availableFor?: string[];

  @ApiPropertyOptional({
    example: 'No',
    description: 'Union membership status',
  })
  @IsString()
  @IsOptional()
  union?: string;

  @ApiPropertyOptional({
    example: 'Yes',
    description: 'Willingness to relocate for shoots',
  })
  @IsString()
  @IsOptional()
  relocate?: string;

  // Physical Specs
  @ApiPropertyOptional({ example: 172, description: 'Height in centimeters' })
  @IsNumber()
  @IsOptional()
  height?: number;

  @ApiPropertyOptional({ example: 64, description: 'Weight in kilograms' })
  @IsNumber()
  @IsOptional()
  weight?: number;

  @ApiPropertyOptional({
    example: 'Athletic',
    description: 'Physical build category',
  })
  @IsString()
  @IsOptional()
  bodyType?: string;

  @ApiPropertyOptional({
    example: 'Wheatish',
    description: 'Skin tone category',
  })
  @IsString()
  @IsOptional()
  skinTone?: string;

  @ApiPropertyOptional({ example: 'Black', description: 'Hair color' })
  @IsString()
  @IsOptional()
  hairColor?: string;

  @ApiPropertyOptional({ example: 'Brown', description: 'Eye color' })
  @IsString()
  @IsOptional()
  eyeColor?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['Hero', 'Character Artist'],
    description: 'Preferred roles to audition for',
  })
  @IsArray()
  @IsOptional()
  preferredRole?: string[];

  @ApiPropertyOptional({
    example: 'Anywhere',
    description: 'Travel bounds availability',
  })
  @IsString()
  @IsOptional()
  travelAvailability?: string;

  @ApiPropertyOptional({
    example: 'Yes',
    description: 'Available for night shifts',
  })
  @IsString()
  @IsOptional()
  nightShoots?: string;

  // Portfolio & Media
  @ApiPropertyOptional({
    example: 'photos/headshot.jpg',
    description: 'Headshot portfolio image S3 key or URL',
  })
  @IsString()
  @IsOptional()
  headshot?: string;

  @ApiPropertyOptional({
    example: 'photos/fullbody.jpg',
    description: 'Full body portfolio image S3 key or URL',
  })
  @IsString()
  @IsOptional()
  fullBody?: string;

  @ApiPropertyOptional({
    example: 'videos/intro.mp4',
    description: 'Self-taped intro video S3 key or URL',
  })
  @IsString()
  @IsOptional()
  introVideo?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['Short Film', 'Advertisement'],
    description: 'Past project category work history',
  })
  @IsArray()
  @IsOptional()
  previousWork?: string[];

  @ApiPropertyOptional({
    example: 'https://instagram.com/jane',
    description: 'Instagram social link',
  })
  @IsString()
  @IsOptional()
  instagram?: string;

  @ApiPropertyOptional({
    example: 'https://youtube.com/jane',
    description: 'YouTube channel link',
  })
  @IsString()
  @IsOptional()
  youtube?: string;

  @ApiPropertyOptional({
    example: 'https://imdb.com/name/nm123',
    description: 'IMDb actor profile link',
  })
  @IsString()
  @IsOptional()
  imdb?: string;

  @ApiPropertyOptional({
    example: 'https://janedoe.com',
    description: 'Personal portfolio website link',
  })
  @IsString()
  @IsOptional()
  website?: string;

  @ApiPropertyOptional({
    example: 'general/resume.pdf',
    description: 'Resume PDF S3 key or URL',
  })
  @IsString()
  @IsOptional()
  resume?: string;

  @ApiPropertyOptional({
    example: 'Best Debut Actor award at State festival',
    description: 'Awards & Achievements',
  })
  @IsString()
  @IsOptional()
  awards?: string;

  @ApiPropertyOptional({
    example: 'Experienced screen actor with classical training.',
    description: 'Brief bio details',
  })
  @IsString()
  @IsOptional()
  bio?: string;
}

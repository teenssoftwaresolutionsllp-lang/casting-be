import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateReportDto } from './dto/create-report.dto';
import { ModerationService } from './moderation.service';

@ApiTags('Content Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ModerationController {
  constructor(private readonly moderationService: ModerationService) {}

  @Post()
  @ApiOperation({ summary: 'Report user-generated content or a profile' })
  @ApiResponse({ status: 201, description: 'Report recorded for review.' })
  async createReport(
    @CurrentUser() user: { sub: string },
    @Body() dto: CreateReportDto,
  ) {
    return this.moderationService.createReport(user.sub, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'View the status of your own report' })
  @ApiResponse({ status: 200, description: 'Report status.' })
  async getOwnReport(
    @CurrentUser() user: { sub: string },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.moderationService.getOwnReport(user.sub, id);
  }
}

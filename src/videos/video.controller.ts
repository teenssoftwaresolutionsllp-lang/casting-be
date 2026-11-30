import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  BadRequestException,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { VideoService } from './video.service';
import { CreateVideoDto } from './dto/create-video.dto';
import { CreateCommentDto } from './dto/create-comment.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';

@ApiTags('Videos')
@Controller('videos')
export class VideoController {
  constructor(private readonly videoService: VideoService) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Post a new video reel / audition video' })
  @ApiResponse({ status: 201, description: 'Video posted successfully.' })
  async create(@CurrentUser() user: any, @Body() dto: CreateVideoDto) {
    return this.videoService.createVideo(user.sub, dto);
  }

  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Retrieve video feeds' })
  @ApiQuery({ name: 'category', required: false, description: 'Filter videos by category' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Number of videos to return (default 4, maximum 100)' })
  @ApiQuery({ name: 'offset', required: false, type: Number, description: 'Number of videos to skip (default 0)' })
  @ApiResponse({ status: 200, description: 'Returns video list annotated with liked state.' })
  async findAll(
    @CurrentUser() user: { sub: string } | undefined,
    @Query('category') category?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.videoService.findAll(user?.sub, category, {
      limit: limit === undefined ? 4 : this.parsePaginationValue('limit', limit),
      offset: offset === undefined ? 0 : this.parsePaginationValue('offset', offset),
    });
  }

  private parsePaginationValue(name: string, value: string): number {
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) {
      throw new BadRequestException(`${name} must be a whole number`);
    }
    return parsed;
  }

  @Get(':id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Retrieve detailed statistics for a single video' })
  @ApiResponse({ status: 200, description: 'Video details retrieved.' })
  async findOne(
    @CurrentUser() user: { sub: string } | undefined,
    @Param('id') id: string,
  ) {
    return this.videoService.findOne(id, user?.sub);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Delete your own video or photo post' })
  @ApiResponse({ status: 200, description: 'Post deleted.' })
  async delete(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.videoService.deleteVideo(id, user.sub);
  }

  @Post(':id/like')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Like or unlike a video' })
  @ApiResponse({ status: 200, description: 'Returns video liked state.' })
  async toggleLike(@CurrentUser() user: any, @Param('id') id: string) {
    return this.videoService.toggleLikeVideo(id, user.sub);
  }

  @Post(':id/view')
  @UseGuards(OptionalJwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Increment video view counter' })
  @ApiResponse({ status: 200, description: 'Views incremented.' })
  async incrementView(
    @CurrentUser() user: { sub: string } | undefined,
    @Param('id') id: string,
  ) {
    return this.videoService.incrementViews(id, user?.sub);
  }

  @Get(':id/comments')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Get comments thread list for a video' })
  @ApiResponse({ status: 200, description: 'Returns list of comments.' })
  async getComments(
    @CurrentUser() user: { sub: string } | undefined,
    @Param('id') id: string,
  ) {
    return this.videoService.getComments(id, user?.sub);
  }

  @Post(':id/comments')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Post a comment on a video' })
  @ApiResponse({ status: 201, description: 'Comment created.' })
  async postComment(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: CreateCommentDto,
  ) {
    return this.videoService.postComment(id, user.sub, dto);
  }

  @Post('comments/:commentId/like')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Like or unlike a comment' })
  @ApiResponse({ status: 200, description: 'Toggled comment like state.' })
  async toggleLikeComment(@CurrentUser() user: any, @Param('commentId') commentId: string) {
    return this.videoService.toggleLikeComment(commentId, user.sub);
  }
}

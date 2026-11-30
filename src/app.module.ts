import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';

import { DbModule } from './db/db.module';
import { StorageModule } from './storage/storage.module';
import { MediaModule } from './media/media.module';
import { AuthModule } from './auth/auth.module';
import { UserModule } from './users/user.module';
import { VideoModule } from './videos/video.module';  
import { AuditionModule } from './auditions/audition.module';
import { ApplicationModule } from './applications/application.module';
import { ChatModule } from './chat/chat.module';
import { NotificationModule } from './notifications/notification.module';
import { StoriesModule } from './stories/stories.module';
import { ActivityLogModule } from './activity-log/activity-log.module';
import { AdminModule } from './admin/admin.module';
import { FaceModule } from './face/face.module';
import { StatsModule } from './stats/stats.module';
import { HelpModule } from './help/help.module';
import { ModerationModule } from './moderation/moderation.module';

@Module({
  imports: [
    // Global environment config
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    // Global JWT registration
    JwtModule.registerAsync({
      global: true,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET') || 'supersecretjwtkeyforcastingapp2026',
        signOptions: { expiresIn: '7d' },
      }),
    }),
    
    // Application feature modules
    DbModule,
    StorageModule,
    MediaModule,
    UserModule,
    AuthModule,
    VideoModule,
    AuditionModule,
    ApplicationModule,
    ChatModule,
    NotificationModule,
    StoriesModule,
    ActivityLogModule,
    AdminModule,
    FaceModule,
    StatsModule,
    HelpModule,
    ModerationModule,
  ],
})
export class AppModule {}

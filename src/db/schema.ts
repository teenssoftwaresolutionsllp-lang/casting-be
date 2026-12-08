import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  primaryKey,
  jsonb,
  index,
  real,
  uniqueIndex,
  varchar,
  check,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { sql } from 'drizzle-orm';

const timestampWithTimezone = (name: string) =>
  timestamp(name, { withTimezone: true });

// ==========================================
// USERS TABLE
// ==========================================
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  username: text('username').unique(),
  email: text('email').unique(),
  phone: varchar('phone', { length: 15 }).unique(),
  phoneVerifiedAt: timestampWithTimezone('phone_verified_at'),
  mobile: text('mobile').unique(),
  password: text('password'),
  passwordResetTokenHash: text('password_reset_token_hash'),
  passwordResetExpiresAt: timestampWithTimezone('password_reset_expires_at'),
  fullName: text('full_name').notNull(),
  age: integer('age'),
  stageName: text('stage_name'),
  dob: text('dob'),
  gender: text('gender'),
  country: text('country'),
  state: text('state'),
  city: text('city'),
  address: text('address'),
  postalCode: text('postal_code'),
  profilePhoto: text('profile_photo'),
  role: text('role').notNull(), // 'artist' | 'audience'
  accountStatus: text('account_status').default('active').notNull(),
  suspendedUntil: timestampWithTimezone('suspended_until'),
  statusReason: text('status_reason'),
  profileModerationStatus: text('profile_moderation_status')
    .default('approved')
    .notNull(),

  // Professional Specs (Artist role)
  category: text('category'), // 'Actor' | 'Actress' | 'Model' | 'Dancer' etc.
  experience: text('experience'),
  skills: jsonb('skills').$type<string[]>(),
  languages: jsonb('languages').$type<string[]>(),
  preferredLanguage: jsonb('preferred_language').$type<string[]>(),
  qualification: text('qualification'),
  institute: text('institute'),
  occupation: text('occupation'),
  availableFor: jsonb('available_for').$type<string[]>(),
  union: text('union'), // 'Yes' | 'No'
  relocate: text('relocate'), // 'Yes' | 'No'

  // Physical Specs
  height: integer('height'), // in cm
  weight: integer('weight'), // in kg
  bodyType: text('body_type'),
  skinTone: text('skin_tone'),
  hairColor: text('hair_color'),
  eyeColor: text('eye_color'),
  preferredRole: jsonb('preferred_role').$type<string[]>(),
  travelAvailability: text('travel_availability'),
  nightShoots: text('night_shoots'), // 'Yes' | 'No'

  // Portfolio & Media
  headshot: text('headshot'),
  fullBody: text('full_body'),
  introVideo: text('intro_video'),
  previousWork: jsonb('previous_work').$type<string[]>(),
  instagram: text('instagram'),
  youtube: text('youtube'),
  facebookUrl: text('facebook_url'),
  imdb: text('imdb'),
  website: text('website'),
  resume: text('resume'),
  awards: text('awards'),
  bio: text('bio'),
  trkCode: text('trk_code').unique(), // Auto-generated: TRK260001, TRK260002...
  emailVerified: boolean('email_verified').default(false).notNull(),
  fcmToken: text('fcm_token'), // Firebase Cloud Messaging device push token
  createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
  updatedAt: timestampWithTimezone('updated_at').defaultNow().notNull(),
}, (table) => [
  check(
    'users_account_status_check',
    sql`${table.accountStatus} in ('active', 'suspended', 'banned')`,
  ),
  check(
    'users_profile_moderation_status_check',
    sql`${table.profileModerationStatus} in ('pending', 'approved', 'removed')`,
  ),
]);

// ==========================================
// FACE VERIFICATION
// ==========================================
export const faceTemplates = pgTable(
  'face_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    templateEncrypted: text('template_encrypted').notNull(),
    iv: text('iv').notNull(),
    authTag: text('auth_tag').notNull(),
    keyVersion: integer('key_version').notNull(),
    modelVersion: text('model_version').notNull(),
    status: text('status').default('active').notNull(),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
    revokedAt: timestampWithTimezone('revoked_at'),
  },
  (table) => [
    uniqueIndex('face_templates_one_active_per_user_idx')
      .on(table.userId)
      .where(sql`${table.status} = 'active'`),
    index('face_templates_user_status_idx').on(table.userId, table.status),
  ],
);

export const faceChallenges = pgTable(
  'face_challenges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    nonce: text('nonce').notNull(),
    purpose: text('purpose').notNull(),
    expiresAt: timestampWithTimezone('expires_at').notNull(),
    usedAt: timestampWithTimezone('used_at'),
  },
  (table) => [
    index('face_challenges_user_expiry_idx').on(table.userId, table.expiresAt),
  ],
);

export const faceAttempts = pgTable(
  'face_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    challengeId: uuid('challenge_id').references(() => faceChallenges.id, {
      onDelete: 'set null',
    }),
    purpose: text('purpose'),
    result: text('result').notNull(),
    similarityScore: real('similarity_score'),
    livenessPassed: boolean('liveness_passed').notNull(),
    deviceId: text('device_id'),
    ip: text('ip'),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('face_attempts_user_created_idx').on(table.userId, table.createdAt),
    index('face_attempts_user_ip_created_idx').on(
      table.userId,
      table.ip,
      table.createdAt,
    ),
  ],
);

export const biometricConsents = pgTable(
  'biometric_consents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    consentVersion: text('consent_version').notNull(),
    acceptedAt: timestampWithTimezone('accepted_at').defaultNow().notNull(),
  },
  (table) => [
    index('biometric_consents_user_accepted_idx').on(
      table.userId,
      table.acceptedAt,
    ),
  ],
);

// ==========================================
// STORIES (24-hour media posts)
// ==========================================
export const stories = pgTable(
  'stories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    creatorId: uuid('creator_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    mediaUrl: text('media_url').notNull(),
    mediaType: text('media_type').notNull(),
    expiresAt: timestampWithTimezone('expires_at').notNull(),
    moderationStatus: text('moderation_status').default('approved').notNull(),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('stories_expires_at_idx').on(table.expiresAt),
    index('stories_creator_created_at_idx').on(
      table.creatorId,
      table.createdAt,
    ),
    check(
      'stories_moderation_status_check',
      sql`${table.moderationStatus} in ('pending', 'approved', 'removed')`,
    ),
  ],
);

export const storyViews = pgTable(
  'story_views',
  {
    storyId: uuid('story_id')
      .references(() => stories.id, { onDelete: 'cascade' })
      .notNull(),
    viewerId: uuid('viewer_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    viewedAt: timestampWithTimezone('viewed_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.storyId, table.viewerId] })],
);

// ==========================================
// STORY LIKES TABLE
// ==========================================
export const storyLikes = pgTable(
  'story_likes',
  {
    storyId: uuid('story_id')
      .references(() => stories.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.storyId, table.userId] }),
    index('story_likes_user_id_idx').on(table.userId),
  ],
);

// ==========================================
// STORY REPLIES TABLE
// ==========================================
export const storyReplies = pgTable(
  'story_replies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    storyId: uuid('story_id')
      .references(() => stories.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    text: text('text').notNull(),
    moderationStatus: text('moderation_status').default('approved').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('story_replies_story_id_idx').on(table.storyId),
    index('story_replies_user_id_idx').on(table.userId),
    check(
      'story_replies_moderation_status_check',
      sql`${table.moderationStatus} in ('pending', 'approved', 'removed')`,
    ),
  ],
);

// ==========================================
// FOLLOWS RELATIONSHIP TABLE (Self-referencing Many-to-Many)
// ==========================================
export const follows = pgTable(
  'follows',
  {
    followerId: uuid('follower_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    followingId: uuid('following_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [
    {
      pk: primaryKey({ columns: [table.followerId, table.followingId] }),
    },
    index('follows_follower_id_idx').on(table.followerId),
    index('follows_following_id_idx').on(table.followingId),
  ],
);

// ==========================================
// VIDEOS TABLE
// ==========================================
export const videos = pgTable('videos', {
  id: uuid('id').defaultRandom().primaryKey(),
  creatorId: uuid('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  category: text('category').notNull(), // 'Films' | 'Ads' | 'TV' | 'Music Videos'
  title: text('title').notNull(),
  desc: text('desc').notNull(),
  url: text('url').notNull(), // S3 object key or legacy media URL
  thumb: text('thumb').notNull(), // S3 object key or legacy thumbnail URL
  hlsUrl: text('hls_url'), // S3 key or URL to HLS master.m3u8
  optimizedUrl: text('optimized_url'), // S3 key or URL to faststart 720p H.264 MP4
  processingStatus: text('processing_status').default('pending').notNull(),
  width: integer('width'),
  height: integer('height'),
  durationSec: real('duration_sec'),
  moderationStatus: text('moderation_status').default('approved').notNull(),
  viewsCount: integer('views_count').default(0).notNull(),
  likesCount: integer('likes_count').default(0).notNull(),
  createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
}, (table) => [
  check(
    'videos_moderation_status_check',
    sql`${table.moderationStatus} in ('pending', 'approved', 'removed')`,
  ),
  check(
    'videos_processing_status_check',
    sql`${table.processingStatus} in ('pending', 'processing', 'ready', 'failed')`,
  ),
  index('videos_feed_moderation_created_idx').on(
    table.moderationStatus,
    table.createdAt,
  ),
  index('videos_creator_created_idx').on(table.creatorId, table.createdAt),
]);

// ==========================================
// VIDEO LIKES TABLE
// ==========================================
export const videoLikes = pgTable(
  'video_likes',
  {
    videoId: uuid('video_id')
      .references(() => videos.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [
    {
      pk: primaryKey({ columns: [table.videoId, table.userId] }),
    },
    index('video_likes_user_id_idx').on(table.userId),
    index('video_likes_video_id_idx').on(table.videoId),
  ],
);

// ==========================================
// COMMENTS TABLE
// ==========================================
export const comments = pgTable('comments', {
  id: uuid('id').defaultRandom().primaryKey(),
  videoId: uuid('video_id')
    .references(() => videos.id, { onDelete: 'cascade' })
    .notNull(),
  userId: uuid('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  text: text('text').notNull(),
  moderationStatus: text('moderation_status').default('approved').notNull(),
  likesCount: integer('likes_count').default(0).notNull(),
  createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
}, (table) => [
  check(
    'comments_moderation_status_check',
    sql`${table.moderationStatus} in ('pending', 'approved', 'removed')`,
  ),
]);

// ==========================================
// COMMENT LIKES TABLE
// ==========================================
export const commentLikes = pgTable(
  'comment_likes',
  {
    commentId: uuid('comment_id')
      .references(() => comments.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [
    {
      pk: primaryKey({ columns: [table.commentId, table.userId] }),
    },
    index('comment_likes_user_id_idx').on(table.userId),
    index('comment_likes_comment_id_idx').on(table.commentId),
  ],
);

// ==========================================
// AUDITIONS TABLE (Casting Calls)
// ==========================================
export const auditions = pgTable('auditions', {
  id: uuid('id').defaultRandom().primaryKey(),
  creatorId: uuid('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  category: text('category').notNull(), // Cinema craft category
  role: text('role').notNull(),
  roleAgeMin: integer('role_age_min'),
  roleAgeMax: integer('role_age_max'),
  roleGender: text('role_gender'),
  location: text('location').notNull(),
  pay: text('pay'),
  deadline: text('deadline').notNull(),
  lang: text('lang').notNull(),
  desc: text('desc').notNull(),
  status: text('status').default('OPEN').notNull(), // 'OPEN' | 'CLOSED'
  createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
});

// ==========================================
// APPLICATIONS TABLE
// ==========================================
export const applications = pgTable('applications', {
  id: uuid('id').defaultRandom().primaryKey(),
  auditionId: uuid('audition_id')
    .references(() => auditions.id, { onDelete: 'cascade' })
    .notNull(),
  applicantId: uuid('applicant_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  coverLetter: text('cover_letter').notNull(),
  status: text('status').default('PENDING').notNull(), // 'PENDING' | 'SHORTLISTED' | 'ACCEPTED' | 'REJECTED'
  details: text('details')
    .default('Pending selection decision callback from review agency panel.')
    .notNull(),
  createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
});

// ==========================================
// CHATS TABLE
// ==========================================
export const chats = pgTable('chats', {
  id: uuid('id').defaultRandom().primaryKey(),
  requestStatus: text('request_status').default('accepted').notNull(),
  requesterId: uuid('requester_id').references(() => users.id, {
    onDelete: 'cascade',
  }),
  createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
}, (table) => [
  check(
    'chats_request_status_check',
    sql`${table.requestStatus} in ('pending', 'accepted', 'declined')`,
  ),
  check(
    'chats_pending_requester_check',
    sql`${table.requestStatus} <> 'pending' or ${table.requesterId} is not null`,
  ),
  index('chats_request_status_requester_idx').on(
    table.requestStatus,
    table.requesterId,
  ),
]);

// ==========================================
// CHAT PARTICIPANTS TABLE
// ==========================================
export const chatParticipants = pgTable(
  'chat_participants',
  {
    chatId: uuid('chat_id')
      .references(() => chats.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => {
    return [
      {
        pk: primaryKey({ columns: [table.chatId, table.userId] }),
      },
    ];
  },
);

// ==========================================
// MESSAGES TABLE
// ==========================================
export const messages = pgTable('messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  chatId: uuid('chat_id')
    .references(() => chats.id, { onDelete: 'cascade' })
    .notNull(),
  senderId: uuid('sender_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  text: text('text').notNull(),
  moderationStatus: text('moderation_status').default('approved').notNull(),
  createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
}, (table) => [
  check(
    'messages_moderation_status_check',
    sql`${table.moderationStatus} in ('pending', 'approved', 'removed')`,
  ),
]);

// ==========================================
// NOTIFICATIONS TABLE
// ==========================================
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    actorId: uuid('actor_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    type: text('type').default('GENERAL').notNull(),
    title: text('title').notNull(),
    text: text('text').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    read: boolean('read').default(false).notNull(),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('notifications_user_created_at_idx').on(
      table.userId,
      table.createdAt,
    ),
    index('notifications_user_read_idx').on(table.userId, table.read),
  ],
);

// ==========================================
// ACTIVITY LOGS TABLE (Audit Trail)
// ==========================================
export const activityLogs = pgTable(
  'activity_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    action: text('action').notNull(), // 'REGISTER', 'LOGIN', 'PROFILE_UPDATE', 'VIDEO_UPLOAD', 'AUDITION_CREATE', 'APPLICATION_SUBMIT', 'FOLLOW', 'UNFOLLOW', 'STORY_CREATE', 'COMMENT', 'LIKE', 'REPORT', 'ADMIN_LOGIN', 'PASSWORD_CHANGE'
    entity: text('entity'), // 'user', 'video', 'audition', 'application', 'story', 'comment'
    entityId: text('entity_id'), // ID of the related entity
    details: jsonb('details').$type<Record<string, any>>(), // Additional context data
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('activity_logs_user_id_idx').on(table.userId),
    index('activity_logs_action_idx').on(table.action),
    index('activity_logs_created_at_idx').on(table.createdAt),
  ],
);

// ==========================================
// ADMIN USERS TABLE (Separate admin credentials)
// ==========================================
export const adminUsers = pgTable('admin_users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').unique().notNull(),
  password: text('password').notNull(),
  fullName: text('full_name').notNull(),
  role: text('role').default('admin').notNull(), // 'admin' | 'super_admin'
  isActive: boolean('is_active').default(true).notNull(),
  lastLoginAt: timestampWithTimezone('last_login_at'),
  createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
});

export const userBlocks = pgTable(
  'user_blocks',
  {
    blockerId: uuid('blocker_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    blockedUserId: uuid('blocked_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.blockerId, table.blockedUserId] }),
    index('user_blocks_blocked_user_id_idx').on(table.blockedUserId),
    check(
      'user_blocks_no_self_block_check',
      sql`${table.blockerId} <> ${table.blockedUserId}`,
    ),
  ],
);

export const contentReports = pgTable(
  'content_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reporterId: uuid('reporter_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    reason: text('reason').notNull(),
    description: text('description'),
    status: text('status').default('submitted').notNull(),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
    updatedAt: timestampWithTimezone('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('content_reports_one_open_per_reporter_target_idx')
      .on(table.reporterId, table.targetType, table.targetId)
      .where(sql`${table.status} in ('submitted', 'reviewing')`),
    index('content_reports_reporter_created_at_idx').on(
      table.reporterId,
      table.createdAt,
    ),
    index('content_reports_status_created_at_idx').on(
      table.status,
      table.createdAt,
    ),
    index('content_reports_target_idx').on(table.targetType, table.targetId),
    check(
      'content_reports_target_type_check',
      sql`${table.targetType} in ('video', 'comment', 'story', 'story_reply', 'profile', 'message')`,
    ),
    check(
      'content_reports_reason_check',
      sql`${table.reason} in ('harassment_bullying', 'hate_speech', 'sexual_content', 'violence', 'spam', 'impersonation', 'other')`,
    ),
    check(
      'content_reports_status_check',
      sql`${table.status} in ('submitted', 'reviewing', 'dismissed', 'actioned')`,
    ),
  ],
);

export const termsAcceptances = pgTable(
  'terms_acceptances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    accepted: boolean('accepted').notNull(),
    termsVersion: text('terms_version').notNull(),
    acceptedAt: timestampWithTimezone('accepted_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('terms_acceptances_user_version_idx').on(
      table.userId,
      table.termsVersion,
    ),
    index('terms_acceptances_user_accepted_at_idx').on(
      table.userId,
      table.acceptedAt,
    ),
  ],
);

export const moderationRecords = pgTable(
  'moderation_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    submitterId: uuid('submitter_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: text('status').default('pending').notNull(),
    reason: text('reason'),
    reviewedByAdminId: uuid('reviewed_by_admin_id').references(
      () => adminUsers.id,
      { onDelete: 'set null' },
    ),
    reviewedAt: timestampWithTimezone('reviewed_at'),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
    updatedAt: timestampWithTimezone('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('moderation_records_target_idx').on(
      table.targetType,
      table.targetId,
    ),
    index('moderation_records_status_created_at_idx').on(
      table.status,
      table.createdAt,
    ),
    check(
      'moderation_records_status_check',
      sql`${table.status} in ('pending', 'approved', 'removed')`,
    ),
    check(
      'moderation_records_target_type_check',
      sql`${table.targetType} in ('profile', 'video', 'comment', 'story', 'message', 'story_reply')`,
    ),
  ],
);

export const moderationActions = pgTable(
  'moderation_actions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    adminId: uuid('admin_id')
      .references(() => adminUsers.id, { onDelete: 'restrict' })
      .notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    reportId: uuid('report_id').references(() => contentReports.id, {
      onDelete: 'set null',
    }),
    action: text('action').notNull(),
    reason: text('reason'),
    details: jsonb('details').$type<Record<string, unknown>>(),
    createdAt: timestampWithTimezone('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('moderation_actions_target_created_at_idx').on(
      table.targetType,
      table.targetId,
      table.createdAt,
    ),
    index('moderation_actions_admin_created_at_idx').on(
      table.adminId,
      table.createdAt,
    ),
  ],
);

// ==========================================
// RELATIONS DEFINITIONS (For ease of querying in ORM if needed)
// ==========================================
export const usersRelations = relations(users, ({ many }) => ({
  videos: many(videos),
  videoLikes: many(videoLikes),
  comments: many(comments),
  commentLikes: many(commentLikes),
  auditions: many(auditions),
  applications: many(applications),
  notifications: many(notifications),
  chatParticipants: many(chatParticipants),
  messages: many(messages),
  activityLogs: many(activityLogs),
}));

export const videosRelations = relations(videos, ({ one, many }) => ({
  creator: one(users, { fields: [videos.creatorId], references: [users.id] }),
  likes: many(videoLikes),
  comments: many(comments),
}));

export const videoLikesRelations = relations(videoLikes, ({ one }) => ({
  video: one(videos, { fields: [videoLikes.videoId], references: [videos.id] }),
  user: one(users, { fields: [videoLikes.userId], references: [users.id] }),
}));

export const commentsRelations = relations(comments, ({ one, many }) => ({
  video: one(videos, { fields: [comments.videoId], references: [videos.id] }),
  user: one(users, { fields: [comments.userId], references: [users.id] }),
  likes: many(commentLikes),
}));

export const commentLikesRelations = relations(commentLikes, ({ one }) => ({
  comment: one(comments, {
    fields: [commentLikes.commentId],
    references: [comments.id],
  }),
  user: one(users, { fields: [commentLikes.userId], references: [users.id] }),
}));

export const auditionsRelations = relations(auditions, ({ one, many }) => ({
  creator: one(users, {
    fields: [auditions.creatorId],
    references: [users.id],
  }),
  applications: many(applications),
}));

export const applicationsRelations = relations(applications, ({ one }) => ({
  audition: one(auditions, {
    fields: [applications.auditionId],
    references: [auditions.id],
  }),
  applicant: one(users, {
    fields: [applications.applicantId],
    references: [users.id],
  }),
}));

export const chatsRelations = relations(chats, ({ many }) => ({
  participants: many(chatParticipants),
  messages: many(messages),
}));

export const chatParticipantsRelations = relations(
  chatParticipants,
  ({ one }) => ({
    chat: one(chats, {
      fields: [chatParticipants.chatId],
      references: [chats.id],
    }),
    user: one(users, {
      fields: [chatParticipants.userId],
      references: [users.id],
    }),
  }),
);

export const messagesRelations = relations(messages, ({ one }) => ({
  chat: one(chats, { fields: [messages.chatId], references: [chats.id] }),
  sender: one(users, { fields: [messages.senderId], references: [users.id] }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
}));

export const activityLogsRelations = relations(activityLogs, ({ one }) => ({
  user: one(users, { fields: [activityLogs.userId], references: [users.id] }),
}));

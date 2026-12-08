import * as dotenv from 'dotenv';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ConfigService } from '@nestjs/config';
import * as schema from '../db/schema';
import { S3Service } from '../storage/s3.service';
import { VideoRepository } from './video.repository';
import { VideoTranscoderService } from './video-transcoder.service';

dotenv.config();

function parseArgs(argv: string[]) {
  const force = argv.includes('--force');
  const dryRun = argv.includes('--dry-run');
  const limitIdx = argv.findIndex((a) => a === '--limit');
  const limitRaw = limitIdx !== -1 ? Number(argv[limitIdx + 1]) : undefined;
  const limit = Number.isFinite(limitRaw) && limitRaw! > 0 ? limitRaw : undefined;
  return { force, dryRun, limit };
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL environment variable is missing.');
    process.exit(1);
  }

  const { force, dryRun, limit } = parseArgs(process.argv.slice(2));
  const pool = new Pool({ connectionString: databaseUrl });

  try {
    const db = drizzle(pool, { schema });
    const config = new ConfigService(process.env);
    const s3 = new S3Service(config);
    const repo = new VideoRepository(db);
    const transcoder = new VideoTranscoderService(config, s3, repo);

    const videos = await repo.findPendingForTranscoding({ force, limit });
    console.log(
      `Found ${videos.length} video(s) needing optimization (force=${force}, dryRun=${dryRun}).`,
    );

    if (dryRun) {
      for (const v of videos) {
        console.log(`  - ${v.id} [${v.processingStatus}] ${v.url}`);
      }
      return;
    }

    let processed = 0;
    let skipped = 0;
    let failed = 0;

    for (let i = 0; i < videos.length; i += 1) {
      const video = videos[i];
      const prefix = `[${i + 1}/${videos.length}]`;
      try {
        console.log(`${prefix} Processing ${video.id} (${video.url})...`);
        const res = await transcoder.processVideo(video.id, { force });
        if (res.mode === 'skipped') {
          skipped += 1;
          console.log(`${prefix} Skipped ${video.id}`);
        } else {
          processed += 1;
          console.log(
            `${prefix} Done (${res.mode}) -> hls=${res.hlsUrl ?? 'pending'}, mp4=${res.optimizedUrl ?? 'pending'}`,
          );
        }
      } catch (err) {
        failed += 1;
        console.error(
          `${prefix} Failed ${video.id}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    console.log(
      `Backfill complete: processed=${processed}, skipped=${skipped}, failed=${failed}`,
    );
    if (failed > 0) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Video backfill failed:', err);
  process.exit(1);
});

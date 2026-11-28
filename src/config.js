import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const env = process.env;

export const config = {
  port: Number(env.SILO_PORT || env.PORT || 8096),
  host: env.SILO_HOST || '0.0.0.0',
  dataDir: path.resolve(env.SILO_DATA_DIR || './data'),
  ffmpeg: env.SILO_FFMPEG || 'ffmpeg',
  ffprobe: env.SILO_FFPROBE || 'ffprobe',
  // Minutes between automatic library rescans. 0 disables.
  scanIntervalMinutes: Number(env.SILO_SCAN_INTERVAL_MINUTES ?? 60),
  // Optional: TMDB API key (v3) or read access token (v4) for movie/TV metadata.
  tmdbKey: env.TMDB_API_KEY || '',
  // Extra ffmpeg args for the video encoder, e.g. hardware acceleration.
  // Default is software x264.
  videoEncoder: env.SILO_VIDEO_ENCODER || 'libx264',
  // Render node for VAAPI encoders (h264_vaapi), e.g. Intel/AMD GPUs.
  vaapiDevice: env.SILO_VAAPI_DEVICE || '/dev/dri/renderD128',
  maxTranscodes: Number(env.SILO_MAX_TRANSCODES || 4),
  // Where the folder picker starts. In Docker, mount drives under /media.
  mediaRoot: env.SILO_MEDIA_ROOT || (fs.existsSync('/media') ? '/media' : os.homedir()),
  // Set to 1 behind a reverse proxy so sign-in rate limits use the real client address (X-Forwarded-For).
  trustProxy: env.SILO_TRUST_PROXY === '1' || env.SILO_TRUST_PROXY === 'true',
  sessionDays: Number(env.SILO_SESSION_DAYS || 30),
  // TVs and other device apps stay signed in this long since they were last used.
  deviceDays: Number(env.SILO_DEVICE_DAYS || 365),
};

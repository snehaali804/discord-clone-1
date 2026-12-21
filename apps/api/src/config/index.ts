import dotenv from 'dotenv';
import path from 'path';

const isPortable = process.env.PORTABLE_MODE === '1';

if (process.env.PORTABLE_ENV_FILE) {
  dotenv.config({ path: path.resolve(process.env.PORTABLE_ENV_FILE) });
} else if (!isPortable) {
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });
}

const nodeEnv = process.env.NODE_ENV || 'development';

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  nodeEnv,
  isProd: nodeEnv === 'production',
  portableMode: isPortable,
  portableWebDist: process.env.PORTABLE_WEB_DIST || '',
  cookieSecure:
    process.env.COOKIE_SECURE !== undefined
      ? process.env.COOKIE_SECURE === 'true'
      : nodeEnv === 'production' && !isPortable,
  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres@localhost:5434/discord_clone?schema=public',
  sessionSecret: process.env.SESSION_SECRET || 'discord-clone-dev-secret-key-12345',
  cookieName: 'discord_session',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  googleTranslationApiKey: process.env.GOOGLE_TRANSLATION_API_KEY || '',
  myMemoryEmail: process.env.MYMEMORY_EMAIL || '',
  translationDisablePublicApi: process.env.TRANSLATION_DISABLE_PUBLIC_API === 'true',
};

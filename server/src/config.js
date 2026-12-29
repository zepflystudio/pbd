import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '../..');

for (const f of [path.join(ROOT, '.env')]) {
  if (fs.existsSync(f) && !process.env.SKIP_ENV_FILE) process.loadEnvFile(f);
}

const env = process.env;
const bool = (v, d) => (v === undefined ? d : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));
const int = (v, d) => (v === undefined || v === '' ? d : parseInt(v, 10));

export const config = {
  env: env.NODE_ENV || 'development',
  isProd: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  port: int(env.PORT, 4000),
  databaseUrl: env.DATABASE_URL || '',
  dataDir: path.resolve(ROOT, env.DATA_DIR || 'data'),
  webDir: path.resolve(ROOT, env.WEB_DIR || 'web/out'),
  encryptionKey: env.ENCRYPTION_KEY || '',
  cookieSecure: bool(env.COOKIE_SECURE, env.NODE_ENV === 'production'),
  sessionHours: int(env.SESSION_HOURS, 24 * 14),
  corsOrigin: env.CORS_ORIGIN || '',
  tz: 'Asia/Kolkata',
  company: {
    name: env.COMPANY_NAME || 'PBD Construction',
    address: env.COMPANY_ADDRESS || 'Tapovan, Uttarakhand',
    gstin: env.COMPANY_GSTIN || '05DIJPS9240G1ZY',
    owner: env.COMPANY_OWNER || 'Durvesh Singh',
    stateCode: '05',
  },
  openai: {
    apiKey: env.OPENAI_API_KEY || '',
    model: env.OPENAI_MODEL || 'gpt-5-nano',
    smartModel: env.OPENAI_MODEL_SMART || 'gpt-5-mini',
    visionModel: env.OPENAI_VISION_MODEL || 'gpt-5-mini',
    transcribeModel: env.OPENAI_TRANSCRIBE_MODEL || 'gpt-4o-mini-transcribe',
    dailyTokenBudget: int(env.OPENAI_DAILY_TOKEN_BUDGET, 400000),
    baseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  },
  whatsapp: {
    enabled: bool(env.WA_ENABLED, true),
    dailyLimit: int(env.WA_DAILY_LIMIT, 60),
    minGapSeconds: int(env.WA_MIN_GAP_SECONDS, 8),
  },
  backup: {
    cron: env.BACKUP_CRON || '30 2 * * *',
    keepDays: int(env.BACKUP_KEEP_DAYS, 30),
    dir: path.resolve(ROOT, env.BACKUP_DIR || 'data/backups'),
  },
  uploadMaxMb: int(env.UPLOAD_MAX_MB, 8),
  schedulerEnabled: bool(env.SCHEDULER_ENABLED, env.NODE_ENV !== 'test'),
};

export function assertProdSecrets() {
  if (!config.encryptionKey || Buffer.from(config.encryptionKey, 'hex').length !== 32) {
    throw new Error('ENCRYPTION_KEY must be set to 64 hex chars (32 bytes). Run: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  }
}

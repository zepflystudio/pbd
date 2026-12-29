import { inject } from 'vitest';
process.env.NODE_ENV = 'test';
process.env.SKIP_ENV_FILE = '1';
process.env.SCHEDULER_ENABLED = 'false';
process.env.DATABASE_URL = inject('databaseUrl');
process.env.ENCRYPTION_KEY = inject('encryptionKey');
process.env.DATA_DIR = 'data/test-files';
process.env.BACKUP_DIR = 'data/test-files/backups';

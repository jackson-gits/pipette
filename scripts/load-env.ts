import fs from 'fs';
import path from 'path';

/**
 * Loads .env into process.env using Node's native process.loadEnvFile()
 * so CLI scripts work without a separate `dotenv` dependency.
 */
export function loadLocalEnv(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore if env is already populated
    }
  }
}

loadLocalEnv();

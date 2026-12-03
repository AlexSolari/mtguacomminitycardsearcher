// A fresh migrated in-memory database. Its migration logs a line; that's dropped here, so a test that asserts on
// the logs it captures doesn't have to clear it. (database.test.ts tests the migration, and uses openDatabase.)
import { openDatabase } from '@/server/db/database';
import { configureLogger } from '@/server/observability/logger';

export function openTestDatabase() {
    const previous = configureLogger({ sink: () => {} });
    try {
        return openDatabase(':memory:');
    } finally {
        configureLogger(previous);
    }
}

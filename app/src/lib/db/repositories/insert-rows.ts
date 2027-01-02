import type { Insertable } from 'kysely';

import type { Database } from '../types.generated';
import type { DbExecutor } from '../worker-kysely';

// SQLite rejects a statement with more than 32,766 parameters.
const MAX_STATEMENT_PARAMETERS = 32_000;

/** Every row must set the same columns. */
export function* statementBatches<Row extends object>(rows: Row[]): Generator<Row[]> {
	if (rows.length === 0) return;
	const size = Math.floor(MAX_STATEMENT_PARAMETERS / Object.keys(rows[0]).length);
	for (let start = 0; start < rows.length; start += size) yield rows.slice(start, start + size);
}

export async function insertRows<Table extends keyof Database>(
	db: DbExecutor,
	table: Table,
	rows: Insertable<Database[Table]>[]
): Promise<void> {
	for (const batch of statementBatches(rows)) await db.insertInto(table).values(batch).execute();
}

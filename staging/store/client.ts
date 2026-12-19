import postgres from "postgres";

/**
 * Minimal surface of a postgres.js client used by this module. A real
 * `postgres.Sql` satisfies it; tests inject a fake with the same shape:
 *  - `sql\`...${value}...\``  tagged template, returns a thenable of rows
 *  - `sql(arrayOfValues)`     list helper, used inside `in ${sql(ids)}`
 *  - `sql.unsafe(text)`       used only for the constant migration text
 */
export interface SqlClient {
  <T = Row>(strings: TemplateStringsArray, ...values: unknown[]): PromiseLike<T[]>;
  (values: readonly unknown[]): unknown;
  unsafe(text: string): PromiseLike<unknown>;
}
export type Row = Record<string, unknown>;

/**
 * Creates the pooled client. `prepare: false` is required behind transaction
 * poolers (pgBouncer, Neon, Supabase pooler); `max: 5` keeps serverless
 * function instances from exhausting connection slots. Result columns are
 * camelCased (created_at -> createdAt).
 */
export function createClient(url: string, options: postgres.Options<{}> = {}): SqlClient {
  return postgres(url, {
    ...options,
    prepare: false,
    max: 5,
    transform: { column: { to: undefined, from: postgres.toCamel } },
  }) as unknown as SqlClient;
}

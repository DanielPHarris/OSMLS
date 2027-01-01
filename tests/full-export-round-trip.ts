/*
 * The proof that a full export loses nothing, shared by the database tests and
 * the browser tests: an export's files are loaded into an empty database of the
 * same shape, and every exported table is compared with the original, value by
 * value.
 *
 * The files are read by the export's own reader, which knows nothing of
 * PostgreSQL, and each value is handed back as the text the file holds. So this
 * is the way other software would take an export in, and it is only a test:
 * OSMLS has no import of an export.
 */
import path from "node:path";
import { Client } from "pg";
import { readCsv, type ExportManifest } from "../src/lib/full-export";

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

/**
 * Empties the database at `databaseUrl`, which already has the tables, and fills
 * it from the export. The history's own safeguards and the logging of changes
 * are switched off for this connection: the records are put back as they were,
 * not made anew. Columns the export leaves out are left empty.
 */
export async function loadExport(dir: string, manifest: ExportManifest, databaseUrl: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("set session_replication_role = replica");
    const existing = (await client.query<{ name: string }>(`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)).rows;
    await client.query(`truncate table ${existing.map((t) => ident(t.name)).join(", ")}`);
    for (const [table, listed] of Object.entries(manifest.tables)) {
      // A column the export leaves out has nothing to be filled from, so here it may be empty, whatever the application requires of it.
      for (const column of Object.keys(listed.leftOutColumns)) await client.query(`alter table ${ident(table)} alter column ${ident(column)} drop not null`);
      const types = new Map(
        (
          await client.query<{ name: string; type: string }>(
            `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped`,
            [ident(table)],
          )
        ).rows.map((r) => [r.name, r.type]),
      );
      const insert = `insert into ${ident(table)} (${listed.columns.map(ident).join(", ")}) values (${listed.columns.map((c, i) => `$${i + 1}::${types.get(c)}`).join(", ")})`;
      const records: (string | null)[][] = [];
      await readCsv(path.join(dir, listed.file), (values) => void records.push(values));
      await client.query("begin");
      for (const values of records.slice(1)) await client.query(insert, values);
      await client.query("commit");
    }
  } finally {
    await client.end();
  }
}

/** One line for a table: how many records, and a fingerprint made from every exported value of every record. */
async function fingerprint(client: Client, table: string, columns: readonly string[]): Promise<string> {
  const { rows } = await client.query<{ f: string }>(
    `select count(*) || ' records, ' || coalesce(md5(string_agg(h, '' order by h)), 'none') as f from (select md5(row(${columns.map(ident).join(", ")})::text) as h from ${ident(table)}) s`,
  );
  return rows[0].f;
}

/** The exported tables whose records in the loaded database are not exactly the source's. Empty when nothing was lost. */
export async function tablesThatDiffer(manifest: ExportManifest, sourceUrl: string, loadedUrl: string): Promise<string[]> {
  const source = new Client({ connectionString: sourceUrl });
  const loaded = new Client({ connectionString: loadedUrl });
  await source.connect();
  await loaded.connect();
  try {
    const different: string[] = [];
    for (const [table, listed] of Object.entries(manifest.tables)) {
      const [a, b] = [await fingerprint(source, table, listed.columns), await fingerprint(loaded, table, listed.columns)];
      if (a !== b) different.push(`${table}: the source has ${a}; the loaded copy has ${b}`);
    }
    return different;
  } finally {
    await source.end();
    await loaded.end();
  }
}

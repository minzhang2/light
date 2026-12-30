import Database from "better-sqlite3";
import { ProviderError } from "../input";
import { maxRows, type Row } from "./shared";

export function readSnapshot(buffer: Buffer) {
  // SQLite's in-memory deserializer cannot open a WAL-mode file. Only adjust
  // the uploaded snapshot in memory. There is no external WAL to replay.
  if (buffer[18] === 2 && buffer[19] === 2) buffer[18] = buffer[19] = 1;
  let db: Database.Database | undefined;
  try {
    db = new Database(buffer, { readonly: true });
    db.pragma("trusted_schema = OFF");
    db.pragma("query_only = ON");
    const table = db.prepare("SELECT rootpage FROM sqlite_schema WHERE type='table' AND name='providers' AND rootpage>0").get();
    if (!table) throw new Error();
    const columns = db.pragma("table_info(providers)") as { name: string }[];
    const optional = ["id", "sort_index", "created_at"].filter((field) => columns.some(({ name }) => name === field));
    const fields = ["name", "app_type", "settings_config", ...optional];
    return db.prepare("SELECT " + fields.join(", ") + " FROM providers LIMIT ?").all(maxRows + 1);
  } catch {
    throw new ProviderError("无法读取 CC Switch 数据库，请选择完整的 .db 备份或导出的 .sql 文件。");
  } finally {
    db?.close();
  }
}

// Parse only the literal VALUES emitted by CC Switch. Never run uploaded SQL.
export function readDump(sql: string) {
  const insert = /^[ \t]*INSERT\s+INTO\s+["\x60\[]?providers["\x60\]]?\s*(?:\(([^()]{1,4096})\)\s*)?VALUES\s*/gim;
  const token = /\s*('(?:[^']|'')*'|X'[0-9a-f]*'|NULL|[-+]?\d+(?:\.\d+)?(?:e[+-]?\d+)?|[(),;])\s*/iy;
  const rows: Row[] = [];
  const invalid = () => new ProviderError("无法解析 CC Switch 供应商数据，请重新导出 SQL 备份。");
  function next() {
    const match = token.exec(sql);
    if (!match) throw invalid();
    return match[1];
  }
  let match;
  while ((match = insert.exec(sql))) {
    const columns = match[1]?.split(",").map((name) => name.trim().replace(/["\x60[\]]/g, "").toLowerCase())
      ?? ["id", "app_type", "name", "settings_config", "website_url", "category", "created_at", "sort_index"];
    token.lastIndex = insert.lastIndex;
    let delimiter;
    do {
      if (next() !== "(") throw invalid();
      const row: Row = {};
      let i = 0;
      do {
        const value = next();
        if (/^[(),;]$/.test(value)) throw invalid();
        const column = columns[i++];
        if (["id", "name", "app_type", "settings_config"].includes(column) && value.startsWith("'")) {
          row[column] = value.slice(1, -1).replaceAll("''", "'");
        }
        if ((column === "sort_index" || column === "created_at") && value !== "NULL") {
          row[column] = Number(value.replaceAll("'", ""));
        }
        delimiter = next();
      } while (delimiter === ",");
      if (delimiter !== ")" || (match[1] && i !== columns.length)) throw invalid();
      rows.push(row);
      if (rows.length > maxRows) throw new ProviderError("单次最多导入 2000 条供应商记录。");
      delimiter = next();
    } while (delimiter === ",");
    if (delimiter !== ";") throw invalid();
    insert.lastIndex = token.lastIndex;
  }
  if (!rows.length) throw new ProviderError("未识别到 CC Switch 的供应商表。");
  return rows;
}

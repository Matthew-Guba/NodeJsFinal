const Database = require("better-sqlite3");
const { timeStamp } = require("console");
const path = require("path");

const db = new Database(path.join(__dirname, "portal.db"));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    dealer_id TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sap_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    direction TEXT NOT NULL,
    method TEXT NOT NULL,
    url TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    request_payload TEXT,
    response_payload TEXT
  );
`);

const insertUser = db.prepare(`
  INSERT OR IGNORE INTO users (login, password, dealer_id) VALUES (?, ?, ?)
`);
insertUser.run("dealer1", "secret", "DLR-1001");

function saveSapLog(logData) {
  const statement =
    db.prepare(`INSERT INTO sap_logs(timestamp, direction, method, url, status_code, duration_ms, 
request_payload, response_payload) VALUES (?,?,?,?,?,?,?,?)`);
}
statement.run(
  logData.timestamp || new Date().toISOString(),
  logData.direction || "OUT",
  logData.method,
  logData.url,
  logData.status_code,
  logData.duration_ms,
  logData.request_payload ? JSON.stringify(logData.request_payload) : null,
  logData.response_payload ? JSON.stringify(logData.response_payload) : null,
);

// TODO [ЗАДАЧА 2]: Напиши функцию getRecentLogs(limit = 50), которая возвращает последние 50 записей из sap_logs
// отсортированные по убыванию id (ORDER BY id DESC LIMIT ?).
// Важно: по контракту (п. 3.4) поля должны быть в camelCase (statusCode, durationMs, requestPayload, responsePayload),
// а строки JSON из БД нужно распарсить обратно через JSON.parse().
function getRecentLogs(limit = 50) {
  const statement = db.prepare(`SELECT * FROM sap_logs
    ORDER BY id DESC
    LIMIT ?`);
  const rows = statement.all(limit);

  return rows.map((row) => {
  return {
    id: row.id,
    timestamp: row.timestamp,
    direction: row.direction,
    method: row.method,
    url: row.url,
    statusCode: row.status_code,
    durationMs: row.duration_ms,
    requestPayload: row.request_payload ? JSON.parse(row.request_payload) : null,
    responsePayload: row.response_payload ? JSON.parse(row.response_payload) : null
  };
});
}


module.exports = {
  db,
  saveSapLog,
  getRecentLogs,
};

import Database from 'better-sqlite3';
import fs from 'node:fs';

fs.mkdirSync('data', { recursive: true });
const db = new Database('data/sap.db');

db.exec(fs.readFileSync('db/schema.sql', 'utf8'));
db.exec(fs.readFileSync('db/seed.sql', 'utf8'));

console.log('База data/sap.db создана и заполнена');
db.close();
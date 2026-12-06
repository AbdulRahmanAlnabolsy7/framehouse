import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const products = [
  ['terra', 'Terracotta Form', 'Warm tones · Geometric', 39000, 9],
  ['nocturne', 'Blue Nocturne', 'Deep blue · Celestial', 45000, 4],
  ['olive', 'Olive Study', 'Soft green · Botanical', 39000, 7],
] as const;
type OrderStage = 'confirmed' | 'shipped' | 'delivered';
type Cart = Map<string, number>;
export class StoreError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function openStore(file: string) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS products(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, detail TEXT NOT NULL,
      price INTEGER NOT NULL CHECK(price >= 0), stock INTEGER NOT NULL CHECK(stock >= 0)
    );
    CREATE TABLE IF NOT EXISTS orders(
      id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      total INTEGER NOT NULL CHECK(total >= 0),
      status TEXT NOT NULL CHECK(status IN ('confirmed','shipped','delivered'))
    );
    CREATE TABLE IF NOT EXISTS order_items(
      order_id TEXT NOT NULL REFERENCES orders(id), product_id TEXT NOT NULL REFERENCES products(id),
      name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_price INTEGER NOT NULL CHECK(unit_price >= 0), PRIMARY KEY(order_id,product_id)
    );
  `);
  const seed = db.prepare('INSERT OR IGNORE INTO products VALUES(?,?,?,?,?)');
  for (const row of products) seed.run(...row);
  const product = db.prepare('SELECT id,name,detail,price,stock FROM products WHERE id=?');
  const catalog = () => db.prepare('SELECT id,name,detail,price,stock FROM products ORDER BY rowid').all();
  function order(id: string) {
    const record = db.prepare('SELECT id,created_at,updated_at,total,status FROM orders WHERE id=?').get(id);
    if (!record) throw new StoreError(404, 'Order not found. Check the tracking code.');
    return { ...record, items: db.prepare('SELECT product_id,name,quantity,unit_price FROM order_items WHERE order_id=? ORDER BY product_id').all(id) };
  }
  function buy(cart: Cart) {
    db.exec('BEGIN IMMEDIATE');
    let id: string;
    try {
      const decrement = db.prepare('UPDATE products SET stock=stock-? WHERE id=? AND stock>=?');
      const lines = [...cart].map(([sku, quantity]) => {
        const p = product.get(sku);
        if (!p) throw new StoreError(400, 'An item is not in the catalog.');
        if (Number(decrement.run(quantity, sku, quantity).changes) !== 1) throw new StoreError(409, `Not enough stock for ${p.name}.`);
        return { sku, quantity, price: Number(p.price), name: String(p.name) };
      });
      const total = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
      const now = new Date().toISOString();
      id = randomUUID();
      db.prepare("INSERT INTO orders VALUES(?,?,?,?,'confirmed')").run(id, now, now, total);
      const insert = db.prepare('INSERT INTO order_items VALUES(?,?,?,?,?)');
      for (const line of lines) insert.run(id, line.sku, line.name, line.quantity, line.price);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return order(id);
  }
  function advance(id: string, next: 'shipped' | 'delivered') {
    const allowedFrom: Record<typeof next, OrderStage> = { shipped: 'confirmed', delivered: 'shipped' };
    if (Number(db.prepare('UPDATE orders SET status=?,updated_at=? WHERE id=? AND status=?').run(next, new Date().toISOString(), id, allowedFrom[next]).changes) !== 1) {
      order(id);
      throw new StoreError(409, 'This order cannot move to that stage.');
    }
    return order(id);
  }
  return { catalog, buy, order, advance, close: () => db.close() };
}

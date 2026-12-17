// Generates the demo database used for the listing screenshots: a small coffee roastery shop
// with believable rows, a view, a full-text table, indexes and a trigger.
// Usage: node tools/make-demo.mjs [outputFile]
import { mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const file = resolve(process.argv[2] ?? "scratch/demo/roastery.db");
mkdirSync(dirname(file), { recursive: true });
rmSync(file, { force: true });

const db = new DatabaseSync(file);
db.exec(`
  create table customers(
    id integer primary key autoincrement,
    name text not null,
    email text not null unique,
    city text,
    country text not null default 'AT',
    joined_at text not null default current_timestamp
  );
  create index customers_city on customers(city);

  create table products(
    id integer primary key,
    name text not null,
    origin text not null,
    roast text not null check (roast in ('light', 'medium', 'dark')),
    price_cents integer not null,
    stock integer not null default 0
  );

  create table orders(
    id integer primary key,
    customer_id integer not null references customers(id) on delete cascade,
    status text not null default 'open' check (status in ('open', 'paid', 'shipped', 'cancelled')),
    total_cents integer not null,
    placed_at text not null
  );
  create index orders_customer on orders(customer_id);
  create index orders_status on orders(status, placed_at);

  create table order_items(
    order_id integer not null references orders(id) on delete cascade,
    product_id integer not null references products(id),
    quantity integer not null check (quantity > 0),
    primary key (order_id, product_id)
  ) without rowid;

  create table order_log(id integer primary key, order_id integer, note text, at text);
  create trigger orders_status_log after update of status on orders
  begin
    insert into order_log(order_id, note, at)
    values (new.id, old.status || ' -> ' || new.status, current_timestamp);
  end;

  create view revenue_by_month as
    select substr(placed_at, 1, 7) as month, count(*) as orders, sum(total_cents) / 100.0 as revenue
    from orders where status != 'cancelled' group by 1 order by 1;

  create virtual table product_notes using fts5(name, tasting_notes);
`);

db.exec("begin");
const people = [
  ["Anna Gruber", "Vienna"], ["Lukas Wagner", "Graz"], ["Sophie Huber", "Linz"],
  ["Elias Bauer", "Salzburg"], ["Mia Steiner", "Innsbruck"], ["Jonas Moser", "Vienna"],
  ["Lena Mayer", "Klagenfurt"], ["Felix Hofer", "Vienna"], ["Emma Leitner", "Graz"],
  ["David Berger", "Bregenz"], ["Hannah Fuchs", "St. Pölten"], ["Paul Eder", "Vienna"],
  ["Laura Fischer", "Munich"], ["Noah Schmid", "Zurich"], ["Clara Weber", "Berlin"],
  ["Tobias Winkler", "Linz"], ["Julia Schwarz", "Vienna"], ["Simon Reiter", "Wels"],
  ["Marie Lang", "Dornbirn"], ["Jakob Wolf", "Vienna"], ["Valentina Brunner", "Graz"],
  ["Maximilian Pichler", "Villach"], ["Nora Aigner", "Salzburg"], ["Leon Haas", "Vienna"],
];
const foreign = { Munich: "DE", Berlin: "DE", Zurich: "CH" };
const insertCustomer = db.prepare(
  "insert into customers(name, email, city, country, joined_at) values (?, ?, ?, ?, ?)",
);
people.forEach(([name, city], index) => {
  const email = `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`;
  const joined = `2025-${String((index % 12) + 1).padStart(2, "0")}-${String((index * 7) % 27 + 1).padStart(2, "0")} 09:${String(index * 2).padStart(2, "0")}:00`;
  insertCustomer.run(name, email, city, foreign[city] ?? "AT", joined);
});

const products = [
  ["Yirgacheffe Kochere", "Ethiopia", "light", 1690, 42, "jasmine, bergamot, lemon zest"],
  ["Huila Supremo", "Colombia", "medium", 1390, 58, "red apple, caramel, cocoa"],
  ["Cerrado Mineiro", "Brazil", "dark", 1190, 77, "hazelnut, dark chocolate, low acidity"],
  ["Kiambu AA", "Kenya", "light", 1890, 19, "blackcurrant, grapefruit, tomato leaf"],
  ["Antigua Pastoral", "Guatemala", "medium", 1490, 35, "brown sugar, orange, almond"],
  ["Sumatra Mandheling", "Indonesia", "dark", 1450, 26, "cedar, tobacco, molasses"],
  ["Tarrazú La Pastora", "Costa Rica", "medium", 1590, 31, "honey, peach, milk chocolate"],
  ["House Espresso", "Blend", "dark", 1250, 120, "dark chocolate, roasted nuts"],
];
const insertProduct = db.prepare(
  "insert into products(id, name, origin, roast, price_cents, stock) values (?, ?, ?, ?, ?, ?)",
);
const insertNote = db.prepare("insert into product_notes(name, tasting_notes) values (?, ?)");
products.forEach(([name, origin, roast, price, stock, notes], index) => {
  insertProduct.run(index + 1, name, origin, roast, price, stock);
  insertNote.run(name, notes);
});

const statuses = ["shipped", "shipped", "paid", "shipped", "open", "cancelled", "shipped", "paid"];
const insertOrder = db.prepare(
  "insert into orders(id, customer_id, status, total_cents, placed_at) values (?, ?, ?, ?, ?)",
);
const insertItem = db.prepare(
  "insert into order_items(order_id, product_id, quantity) values (?, ?, ?)",
);
let seed = 7;
const next = (max) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 16) % max;
};
for (let id = 1; id <= 480; id += 1) {
  const month = 1 + Math.floor((id - 1) / 40);
  const day = 1 + next(28);
  const placed = `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")} ${String(8 + next(11)).padStart(2, "0")}:${String(next(60)).padStart(2, "0")}:00`;
  const lines = 1 + next(3);
  const first = next(products.length);
  const chosen = Array.from({ length: lines }, (_, offset) => 1 + ((first + offset * 3) % products.length));
  let total = 0;
  const items = chosen.map((productId) => {
    const quantity = 1 + next(3);
    total += quantity * products[productId - 1][3];
    return [productId, quantity];
  });
  const status = month === 12 && day > 10 ? "open" : statuses[next(statuses.length)];
  insertOrder.run(id, 1 + next(people.length), status, total, placed);
  for (const [productId, quantity] of items) insertItem.run(id, productId, quantity);
}
db.exec("commit");
db.close();
console.log(file);

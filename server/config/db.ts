import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const DB_PATH = path.resolve(DATA_DIR, 'restaurant.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'owner',
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS restaurant_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL,
      tamil_name TEXT NOT NULL,
      logo_url TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      currency TEXT NOT NULL DEFAULT 'INR',
      tax_percent REAL NOT NULL DEFAULT 5.0,
      service_charge_percent REAL NOT NULL DEFAULT 2.5,
      upi_id TEXT NOT NULL DEFAULT 'kaverikitchen@okaxis',
      upi_qr_url TEXT NOT NULL DEFAULT '',
      invoice_footer TEXT NOT NULL DEFAULT 'Thank you for dining with us. Visit again!',
      default_language TEXT NOT NULL DEFAULT 'en',
      available_languages TEXT NOT NULL DEFAULT 'en,ta',
      opening_hours TEXT NOT NULL DEFAULT '11:00 AM - 11:00 PM',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      table_code TEXT,
      capacity INTEGER NOT NULL DEFAULT 4,
      qr_token TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tables_qr_token ON tables(qr_token);

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name_en TEXT NOT NULL,
      name_ta TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      display_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES categories(id),
      name_en TEXT NOT NULL,
      name_ta TEXT NOT NULL,
      description_en TEXT NOT NULL DEFAULT '',
      description_ta TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL CHECK (price >= 0),
      image_url TEXT NOT NULL DEFAULT '',
      is_available INTEGER NOT NULL DEFAULT 1,
      is_popular INTEGER NOT NULL DEFAULT 0,
      is_recommended INTEGER NOT NULL DEFAULT 0,
      prep_duration_mins INTEGER NOT NULL DEFAULT 15 CHECK (prep_duration_mins >= 1),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_menu_items_category ON menu_items(category_id);

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      tracking_token TEXT NOT NULL UNIQUE,
      client_request_id TEXT UNIQUE,
      table_id INTEGER NOT NULL REFERENCES tables(id),
      table_name_snapshot TEXT NOT NULL,
      table_code_snapshot TEXT NOT NULL DEFAULT '',
      subtotal REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      tax_percent_snapshot REAL NOT NULL,
      tax_amount REAL NOT NULL,
      service_charge_percent_snapshot REAL NOT NULL,
      service_charge_amount REAL NOT NULL,
      grand_total REAL NOT NULL,
      overall_status TEXT NOT NULL DEFAULT 'NEW',
      payment_status TEXT NOT NULL DEFAULT 'Pending',
      rejection_reason TEXT NOT NULL DEFAULT '',
      special_instructions TEXT NOT NULL DEFAULT '',
      accepted_at TEXT,
      prep_started_at TEXT,
      estimated_ready_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_orders_tracking_token ON orders(tracking_token);
    CREATE INDEX IF NOT EXISTS idx_orders_table_status ON orders(table_id, overall_status);
    CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
      name_en_snapshot TEXT NOT NULL,
      name_ta_snapshot TEXT NOT NULL,
      unit_price_snapshot REAL NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity >= 1),
      special_instructions TEXT NOT NULL DEFAULT '',
      dish_status TEXT NOT NULL DEFAULT 'Pending',
      prep_duration_mins INTEGER NOT NULL DEFAULT 15,
      prep_started_at TEXT,
      estimated_ready_at TEXT,
      ready_at TEXT,
      status_history_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
      order_number TEXT NOT NULL,
      table_name_snapshot TEXT NOT NULL,
      restaurant_snapshot_json TEXT NOT NULL,
      items_snapshot_json TEXT NOT NULL,
      subtotal REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL,
      service_charge_amount REAL NOT NULL,
      grand_total REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Unpaid',
      payment_status TEXT NOT NULL DEFAULT 'Pending',
      generated_by_admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_invoices_order_id ON invoices(order_id);

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      amount REAL NOT NULL,
      method TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      transaction_ref TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      confirmed_by_admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      confirmed_by_name TEXT NOT NULL DEFAULT '',
      confirmed_at TEXT,
      refunded_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_payments_order_id ON payments(order_id);
  `);

  runTableCodeMigrations();
  seedInitialData();
}

function runTableCodeMigrations(): void {
  const tableCols = db.prepare('PRAGMA table_info(tables)').all() as { name: string }[];
  if (!tableCols.some((c) => c.name === 'table_code')) {
    db.exec('ALTER TABLE tables ADD COLUMN table_code TEXT;');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_tables_table_code ON tables(table_code);');

  const orderCols = db.prepare('PRAGMA table_info(orders)').all() as { name: string }[];
  if (!orderCols.some((c) => c.name === 'table_code_snapshot')) {
    db.exec("ALTER TABLE orders ADD COLUMN table_code_snapshot TEXT NOT NULL DEFAULT '';");
  }

  const existingTables = db
    .prepare('SELECT id, name, table_code FROM tables ORDER BY id ASC')
    .all() as { id: number; name: string; table_code: string | null }[];

  const usedCodes = new Set(
    existingTables
      .map((t) => (t.table_code || '').trim().toUpperCase())
      .filter(Boolean)
  );

  const updateTableCode = db.prepare('UPDATE tables SET table_code = ? WHERE id = ?');
  for (const row of existingTables) {
    if (row.table_code && row.table_code.trim()) continue;
    const match = row.name.trim().match(/^table\s*(\d+)$/i);
    let candidateNum = match ? Number(match[1]) : row.id;
    if (!Number.isInteger(candidateNum) || candidateNum <= 0) {
      candidateNum = row.id;
    }
    let candidate = `TBL${String(candidateNum).padStart(3, '0')}`;
    while (usedCodes.has(candidate)) {
      candidateNum += 1;
      candidate = `TBL${String(candidateNum).padStart(3, '0')}`;
    }
    usedCodes.add(candidate);
    updateTableCode.run(candidate, row.id);
  }

  db.exec(`
    UPDATE orders
    SET table_code_snapshot = COALESCE(
      (SELECT table_code FROM tables WHERE tables.id = orders.table_id),
      ''
    )
    WHERE table_code_snapshot = '';
  `);
}

function seedInitialData(): void {
  const settingsCount = db.prepare('SELECT COUNT(*) as count FROM restaurant_settings').get() as { count: number };
  if (settingsCount.count === 0) {
    db.prepare(`
      INSERT INTO restaurant_settings (
        id, name, tamil_name, logo_url, address, phone, email, currency,
        tax_percent, service_charge_percent, upi_id, upi_qr_url, invoice_footer,
        default_language, available_languages, opening_hours
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      1,
      'Kaveri Kitchen & Spice',
      'காவேரி சமையல்',
      '',
      '42 Cathedral Road, Gopalapuram, Chennai 600086',
      '+91 44 2811 4920',
      'concierge@kaverikitchen.in',
      'INR',
      5.0,
      2.5,
      'kaverikitchen@okicici',
      '',
      'Vanakkam! Thank you for dining at Kaveri Kitchen. All prices include freshly ground spices.',
      'en',
      'en,ta',
      '11:00 AM – 11:00 PM'
    );
  }

  const tablesCount = db.prepare('SELECT COUNT(*) as count FROM tables').get() as { count: number };
  if (tablesCount.count === 0) {
    const insertTable = db.prepare(
      'INSERT INTO tables (name, table_code, capacity, qr_token, is_active, is_archived) VALUES (?, ?, ?, ?, 1, 0)'
    );
    const defaultTables = [
      { name: 'Table 1', table_code: 'TBL001', capacity: 4 },
      { name: 'Table 2', table_code: 'TBL002', capacity: 4 },
      { name: 'Table 3', table_code: 'TBL003', capacity: 2 },
      { name: 'Table 4', table_code: 'TBL004', capacity: 6 },
      { name: 'Table 5', table_code: 'TBL005', capacity: 4 },
    ];
    for (const t of defaultTables) {
      insertTable.run(t.name, t.table_code, t.capacity, crypto.randomBytes(20).toString('hex'));
    }
  }

  const catCount = db.prepare('SELECT COUNT(*) as count FROM categories').get() as { count: number };
  if (catCount.count === 0) {
    const insertCat = db.prepare(
      'INSERT INTO categories (name_en, name_ta, image_url, display_order, is_active) VALUES (?, ?, ?, ?, 1)'
    );
    const biriyaniCat = insertCat.run('Dum Biriyani & Rice', 'தம் பிரியாணி & சாதம்', '/src/assets/images/dish_chicken_biriyani_1796382333457.jpg', 1);
    const startersCat = insertCat.run('Chettinad Starters', 'செட்டிநாடு ஸ்டார்ட்டர்ஸ்', '/src/assets/images/dish_chicken_65_1796382333526.jpg', 2);
    const tiffinCat = insertCat.run('Tiffin & Dosa', 'டிபன் & தோசை', '/src/assets/images/dish_ghee_dosa_1796382335407.jpg', 3);
    const roastCat = insertCat.run('Slow Roasts & Curries', 'வறுவல் & குழம்பு', '/src/assets/images/dish_mutton_sukka_1796382334854.jpg', 4);
    const drinksCat = insertCat.run('Coolers & Filter Coffee', 'பானங்கள் & காபி', '/src/assets/images/dish_lime_cooler_1796382335722.jpg', 5);

    const insertItem = db.prepare(`
      INSERT INTO menu_items (
        category_id, name_en, name_ta, description_en, description_ta,
        price, image_url, is_available, is_popular, is_recommended, prep_duration_mins, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    insertItem.run(
      Number(biriyaniCat.lastInsertRowid),
      'Chicken Dum Biriyani',
      'சிக்கன் தம் பிரியாணி',
      'Fragrant Seeraga Samba rice slow-cooked over wood embers with spiced country chicken, served with onion raita and boiled egg.',
      'சீரக சம்பா அரிசியில் நறுமண மசாலா மற்றும் நாட்டுக்கோழியுடன் மெதுவாக சமைக்கப்பட்ட தம் பிரியாணி.',
      340,
      '/src/assets/images/dish_chicken_biriyani_1796382333457.jpg',
      1, 1, 1, 20
    );

    insertItem.run(
      Number(biriyaniCat.lastInsertRowid),
      'Mutton Seeraga Biriyani',
      'மட்டன் சீரக பிரியாணி',
      'Tender Nilgiri lamb cubes layered with aged Seeraga Samba rice, saffron ghee, and roasted cashews.',
      'இளந்தீயில் சமைக்கப்பட்ட மட்டன் மற்றும் சீரக சம்பா அரிசி பிரியாணி.',
      440,
      '/src/assets/images/dish_chicken_biriyani_1796382333457.jpg',
      1, 0, 1, 25
    );

    insertItem.run(
      Number(startersCat.lastInsertRowid),
      'Chicken 65',
      'சிக்கன் 65',
      'Crisp boneless chicken marinated in Kashmiri chili, ginger-garlic, and curry leaves, tossed with green chilies and shallots.',
      'கறிவேப்பிலை, இஞ்சி பூண்டு மற்றும் மிளகாய் மசாலாவில் பொரித்த மொறுமொறுப்பான சிக்கன் 65.',
      260,
      '/src/assets/images/dish_chicken_65_1796382333526.jpg',
      1, 1, 1, 15
    );

    insertItem.run(
      Number(startersCat.lastInsertRowid),
      'Paneer Pepper Fry',
      'பன்னீர் மிளகு வறுவல்',
      'Artisanal cottage cheese seared with freshly cracked Tellicherry black pepper, bell peppers, and fennel.',
      'கருமிளகு மற்றும் பெருஞ்சீரகத்துடன் வறுத்த மென்மையான பன்னீர்.',
      230,
      '/src/assets/images/dish_chicken_65_1796382333526.jpg',
      1, 0, 0, 12
    );

    insertItem.run(
      Number(tiffinCat.lastInsertRowid),
      'Ghee Roast Masala Dosa',
      'நெய் ரோஸ்ட் மசாலா தோசை',
      'Paper-crisp fermented rice-lentil crepe brushed with pure A2 cow ghee, filled with turmeric potato masala and three chutneys.',
      'சுத்தமான பசு நெய்யில் சுட்ட மொறுமொறுப்பான மசாலா தோசை மற்றும் மூன்று சட்னி வகைகள்.',
      180,
      '/src/assets/images/dish_ghee_dosa_1796382335407.jpg',
      1, 1, 1, 10
    );

    insertItem.run(
      Number(tiffinCat.lastInsertRowid),
      'Podi Uttapam',
      'பொடி ஊத்தப்பம்',
      'Thick golden griddle pancake topped with heirloom Idli Milagai Podi, caramelized shallots, and gingelly oil.',
      'இட்லி மிளகாய் பொடி மற்றும் சின்ன வெங்காயம் தூவிய மென்மையான ஊத்தப்பம்.',
      165,
      '/src/assets/images/dish_ghee_dosa_1796382335407.jpg',
      1, 0, 0, 10
    );

    insertItem.run(
      Number(roastCat.lastInsertRowid),
      'Chettinad Mutton Chukka',
      'செட்டிநாடு மட்டன் சுக்கா',
      'Dry-roasted boneless mutton simmered in stone-ground kalpasi, shallots, and black pepper in a cast-iron skillet.',
      'கல்பாசி, சின்ன வெங்காயம் மற்றும் கருமிளகு சேர்த்து இரும்புச் சட்டியில் வறுத்த மட்டன் சுக்கா.',
      390,
      '/src/assets/images/dish_mutton_sukka_1796382334854.jpg',
      1, 1, 1, 18
    );

    insertItem.run(
      Number(roastCat.lastInsertRowid),
      'Malabar Prawn Roast',
      'மலபார் இறால் வறுவல்',
      'Jumbo tiger prawns caramelized with coconut slivers, curry leaves, and roasted coriander.',
      'தேங்காய் துண்டுகள் மற்றும் கறிவேப்பிலையுடன் வறுத்த பெரிய இறால்.',
      420,
      '/src/assets/images/dish_mutton_sukka_1796382334854.jpg',
      1, 0, 1, 16
    );

    insertItem.run(
      Number(drinksCat.lastInsertRowid),
      'Fresh Lime & Mint Cooler',
      'எலுமிச்சை புதினா கூலர்',
      'Hand-pressed Nilgiri lime juice muddled with garden mint leaves, Himalayan black salt, and crushed ice.',
      'புதிய எலுமிச்சை சாறு, புதினா இலைகள் மற்றும் ஐஸ் சேர்த்த குளிர்பானம்.',
      95,
      '/src/assets/images/dish_lime_cooler_1796382335722.jpg',
      1, 1, 0, 3
    );

    insertItem.run(
      Number(drinksCat.lastInsertRowid),
      'Kumbakonam Degree Coffee',
      'கும்பகோணம் டிகிரி காபி',
      'Traditional brass-davara decoction coffee brewed from Chikmagalur Arabica beans and frothed farm milk.',
      'பித்தளை டவரா தம்ளரில் சுடச்சுட கும்பகோணம் டிகிரி பில்டர் காபி.',
      75,
      '/src/assets/images/dish_lime_cooler_1796382335722.jpg',
      1, 0, 1, 4
    );
  }
}

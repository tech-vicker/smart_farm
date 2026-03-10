const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const path = require('path');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');

const app = express();
const PORT = process.env.PORT || 3000;

let db;

// Initialize database
async function initDB() {
  const SQL = await initSqlJs();
  const fs = require('fs');
  
  // Check if we're on a platform with persistent storage
  const hasPersistentStorage = process.env.PERSISTENT_STORAGE === 'true';
  
  try {
    // Try to load existing database if persistent storage is available
    if (hasPersistentStorage && fs.existsSync('farm.db')) {
      const savedDb = fs.readFileSync('farm.db');
      db = new SQL.Database(savedDb);
      console.log('Loaded existing database');
    } else if (!hasPersistentStorage) {
      // Free tier: use in-memory database (data resets on sleep)
      db = new SQL.Database();
      console.log('Using in-memory database (free tier)');
    } else {
      db = new SQL.Database();
    }
  } catch (e) {
    db = new SQL.Database();
  }
  
  // Users table with email
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      email TEXT UNIQUE,
      password TEXT,
      name TEXT,
      phone TEXT,
      role TEXT DEFAULT 'worker',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS livestock (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tag TEXT UNIQUE,
      species TEXT,
      breed TEXT,
      birthdate TEXT,
      status TEXT DEFAULT 'active',
      weight TEXT,
      health_status TEXT,
      notes TEXT,
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS crops (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      field TEXT,
      croptype TEXT,
      planted TEXT,
      harvest TEXT,
      area REAL,
      expected_yield TEXT,
      status TEXT DEFAULT 'growing',
      notes TEXT,
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT,
      type TEXT,
      category TEXT,
      amount REAL,
      description TEXT,
      payment_method TEXT,
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT,
      details TEXT,
      user_id INTEGER,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create admin user
  const adminExists = db.exec("SELECT * FROM users WHERE username = 'admin'");
  if (adminExists.length === 0 || adminExists[0].values.length === 0) {
    const hash = bcrypt.hashSync('admin123', 10);
    db.run('INSERT INTO users (username, email, password, name, role) VALUES (?, ?, ?, ?, ?)', 
      ['admin', 'admin@farm.com', hash, 'Administrator', 'admin']);
  }
  
  saveDatabase();
  console.log('Database ready!');
}

function saveDatabase() {
  const data = db.export();
  const buffer = Buffer.from(data);
  require('fs').writeFileSync('farm.db', buffer);
}

function dbGet(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  if (stmt.step()) {
    const result = stmt.getAsObject();
    stmt.free();
    return result;
  }
  stmt.free();
  return null;
}

function dbAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

function dbRun(sql, params = []) {
  db.run(sql, params);
  saveDatabase();
}

// Middleware
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(express.static('public'));
app.use(session({
  secret: 'farm-secret-2025',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 86400000, secure: false }
}));

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

function requireLogin(req, res, next) {
  if (req.session.userId) {
    next();
  } else {
    res.redirect('/login');
  }
}

function requireAdmin(req, res, next) {
  if (req.session.userRole === 'admin') {
    next();
  } else {
    res.redirect('/dashboard');
  }
}

// Health check endpoint for Render
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Routes
app.get('/', (req, res) => {
  if (req.session.userId) {
    res.redirect('/dashboard');
  } else {
    res.redirect('/login');
  }
});

// Auth Routes
app.get('/login', (req, res) => {
  if (req.session.userId) {
    return res.redirect('/dashboard');
  }
  res.render('login', { error: null, success: null });
});

app.get('/register', (req, res) => {
  if (req.session.userId) {
    return res.redirect('/dashboard');
  }
  res.render('register', { error: null });
});

app.post('/register', (req, res) => {
  const { name, username, email, password, confirmPassword, phone } = req.body;
  
  if (password !== confirmPassword) {
    return res.render('register', { error: 'Passwords do not match' });
  }
  
  // Check if username exists
  const existingUser = dbGet('SELECT id FROM users WHERE username = ? OR email = ?', [username, email]);
  if (existingUser) {
    return res.render('register', { error: 'Username or email already exists' });
  }
  
  const hash = bcrypt.hashSync(password, 10);
  
  try {
    dbRun('INSERT INTO users (username, email, password, name, phone, role) VALUES (?, ?, ?, ?, ?, ?)', 
      [username, email, hash, name, phone || '', 'worker']);
    dbRun('INSERT INTO activities (action, details) VALUES (?, ?)', ['register', `New user registered: ${username}`]);
    res.render('login', { error: null, success: 'Registration successful! Please login.' });
  } catch (err) {
    res.render('register', { error: err.message });
  }
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  const user = dbGet('SELECT * FROM users WHERE username = ? OR email = ?', [username, username]);
  
  if (!user) {
    return res.render('login', { error: 'Invalid credentials', success: null });
  }
  
  if (bcrypt.compareSync(password, user.password)) {
    req.session.userId = user.id;
    req.session.userName = user.name;
    req.session.userRole = user.role;
    req.session.userEmail = user.email;
    dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['login', `User logged in: ${user.username}`, user.id]);
    res.redirect('/dashboard');
  } else {
    res.render('login', { error: 'Invalid credentials', success: null });
  }
});

// Dashboard
app.get('/dashboard', requireLogin, (req, res) => {
  const livestockCount = dbGet('SELECT COUNT(*) as count FROM livestock WHERE status = ?', ['active']);
  const cropsCount = dbGet('SELECT COUNT(*) as count FROM crops');
  const income = dbGet('SELECT SUM(amount) as total FROM transactions WHERE type = ?', ['income']);
  const expense = dbGet('SELECT SUM(amount) as total FROM transactions WHERE type = ?', ['expense']);
  const activities = dbAll('SELECT * FROM activities ORDER BY timestamp DESC LIMIT 10');
  const users = dbAll('SELECT id, name, username, email, role, created_at FROM users ORDER BY id');
  
  res.render('dashboard', {
    user: req.session,
    stats: { 
      livestock: livestockCount ? livestockCount.count : 0, 
      crops: cropsCount ? cropsCount.count : 0, 
      income: income ? (income.total || 0) : 0,
      expense: expense ? (expense.total || 0) : 0,
      profit: (income ? (income.total || 0) : 0) - (expense ? (expense.total || 0) : 0)
    },
    activities: activities,
    users: users
  });
});

// Profile
app.get('/profile', requireLogin, (req, res) => {
  const user = dbGet('SELECT id, username, email, name, phone, role, created_at FROM users WHERE id = ?', [req.session.userId]);
  res.render('profile', { user: req.session, profile: user, error: null, success: null });
});

app.post('/profile/update', requireLogin, (req, res) => {
  const { name, email, phone, currentPassword, newPassword } = req.body;
  const user = dbGet('SELECT * FROM users WHERE id = ?', [req.session.userId]);
  
  if (newPassword) {
    if (!currentPassword || !bcrypt.compareSync(currentPassword, user.password)) {
      const profile = dbGet('SELECT id, username, email, name, phone, role, created_at FROM users WHERE id = ?', [req.session.userId]);
      return res.render('profile', { user: req.session, profile, error: 'Current password is incorrect', success: null });
    }
    const hash = bcrypt.hashSync(newPassword, 10);
    dbRun('UPDATE users SET name = ?, email = ?, phone = ?, password = ? WHERE id = ?', [name, email, phone || '', hash, req.session.userId]);
  } else {
    dbRun('UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?', [name, email, phone || '', req.session.userId]);
  }
  
  req.session.userName = name;
  req.session.userEmail = email;
  
  const profile = dbGet('SELECT id, username, email, name, phone, role, created_at FROM users WHERE id = ?', [req.session.userId]);
  res.render('profile', { user: req.session, profile, error: null, success: 'Profile updated successfully!' });
});

// Users Management (Admin)
app.get('/users', requireLogin, requireAdmin, (req, res) => {
  const users = dbAll('SELECT id, username, email, name, phone, role, created_at FROM users ORDER BY id');
  res.render('users', { user: req.session, users: users });
});

app.post('/users/update-role', requireLogin, requireAdmin, (req, res) => {
  const { userId, role } = req.body;
  dbRun('UPDATE users SET role = ? WHERE id = ?', [role, userId]);
  res.json({ success: true });
});

app.post('/users/delete', requireLogin, requireAdmin, (req, res) => {
  const { userId } = req.body;
  if (userId == req.session.userId) {
    return res.json({ success: false, error: 'Cannot delete your own account' });
  }
  dbRun('DELETE FROM users WHERE id = ?', [userId]);
  res.json({ success: true });
});

// Livestock
app.get('/livestock', requireLogin, (req, res) => {
  const animals = dbAll('SELECT * FROM livestock ORDER BY id DESC');
  res.render('livestock', { user: req.session, animals: animals });
});

app.post('/livestock/add', requireLogin, (req, res) => {
  const { tag, species, breed, birthdate, weight, health_status, notes } = req.body;
  try {
    dbRun('INSERT INTO livestock (tag, species, breed, birthdate, weight, health_status, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', 
      [tag, species, breed, birthdate, weight, health_status, notes, req.session.userId]);
    dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['add_livestock', `Added animal: ${tag}`, req.session.userId]);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/livestock/edit', requireLogin, (req, res) => {
  const { id, tag, species, breed, birthdate, weight, health_status, notes, status } = req.body;
  try {
    dbRun('UPDATE livestock SET tag = ?, species = ?, breed = ?, birthdate = ?, weight = ?, health_status = ?, notes = ?, status = ? WHERE id = ?',
      [tag, species, breed, birthdate, weight, health_status, notes, status, id]);
    dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['edit_livestock', `Updated animal: ${tag}`, req.session.userId]);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/livestock/delete', requireLogin, (req, res) => {
  const { id } = req.body;
  const animal = dbGet('SELECT tag FROM livestock WHERE id = ?', [id]);
  dbRun('DELETE FROM livestock WHERE id = ?', [id]);
  dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['delete_livestock', `Deleted animal: ${animal.tag}`, req.session.userId]);
  res.json({ success: true });
});

// Crops
app.get('/crops', requireLogin, (req, res) => {
  const crops = dbAll('SELECT * FROM crops ORDER BY id DESC');
  res.render('crops', { user: req.session, crops: crops });
});

app.post('/crops/add', requireLogin, (req, res) => {
  const { field, croptype, planted, harvest, area, expected_yield, status, notes } = req.body;
  try {
    dbRun('INSERT INTO crops (field, croptype, planted, harvest, area, expected_yield, status, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', 
      [field, croptype, planted, harvest, area, expected_yield, status, notes, req.session.userId]);
    dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['add_crop', `Added crop: ${field}`, req.session.userId]);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/crops/edit', requireLogin, (req, res) => {
  const { id, field, croptype, planted, harvest, area, expected_yield, status, notes } = req.body;
  try {
    dbRun('UPDATE crops SET field = ?, croptype = ?, planted = ?, harvest = ?, area = ?, expected_yield = ?, status = ?, notes = ? WHERE id = ?',
      [field, croptype, planted, harvest, area, expected_yield, status, notes, id]);
    dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['edit_crop', `Updated crop: ${field}`, req.session.userId]);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/crops/delete', requireLogin, (req, res) => {
  const { id } = req.body;
  const crop = dbGet('SELECT field FROM crops WHERE id = ?', [id]);
  dbRun('DELETE FROM crops WHERE id = ?', [id]);
  dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['delete_crop', `Deleted crop: ${crop.field}`, req.session.userId]);
  res.json({ success: true });
});

// Finances
app.get('/finances', requireLogin, (req, res) => {
  const transactions = dbAll('SELECT * FROM transactions ORDER BY date DESC LIMIT 100');
  const income = dbGet('SELECT SUM(amount) as total FROM transactions WHERE type = ?', ['income']);
  const expense = dbGet('SELECT SUM(amount) as total FROM transactions WHERE type = ?', ['expense']);
  res.render('finances', { 
    user: req.session, 
    transactions: transactions,
    totals: {
      income: income ? (income.total || 0) : 0,
      expense: expense ? (expense.total || 0) : 0,
      balance: (income ? (income.total || 0) : 0) - (expense ? (expense.total || 0) : 0)
    }
  });
});

app.post('/finances/add', requireLogin, (req, res) => {
  const { date, type, category, amount, description, payment_method } = req.body;
  try {
    dbRun('INSERT INTO transactions (date, type, category, amount, description, payment_method, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', 
      [date, type, category, amount, description, payment_method, req.session.userId]);
    dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['add_transaction', `Added ${type}: KSh ${amount}`, req.session.userId]);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/finances/edit', requireLogin, (req, res) => {
  const { id, date, type, category, amount, description, payment_method } = req.body;
  try {
    dbRun('UPDATE transactions SET date = ?, type = ?, category = ?, amount = ?, description = ?, payment_method = ? WHERE id = ?',
      [date, type, category, amount, description, payment_method, id]);
    dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['edit_transaction', `Updated transaction: KSh ${amount}`, req.session.userId]);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/finances/delete', requireLogin, (req, res) => {
  const { id } = req.body;
  dbRun('DELETE FROM transactions WHERE id = ?', [id]);
  dbRun('INSERT INTO activities (action, details, user_id) VALUES (?, ?, ?)', ['delete_transaction', `Deleted transaction`, req.session.userId]);
  res.json({ success: true });
});

// Export data
app.get('/export/:type', requireLogin, (req, res) => {
  const type = req.params.type;
  let data, filename, headers;
  
  if (type === 'livestock') {
    data = dbAll('SELECT * FROM livestock');
    filename = 'livestock.csv';
    headers = 'ID,Tag,Species,Breed,Birthdate,Status,Weight,Health Status,Notes\n';
  } else if (type === 'crops') {
    data = dbAll('SELECT * FROM crops');
    filename = 'crops.csv';
    headers = 'ID,Field,Crop Type,Planted,Harvest,Area,Expected Yield,Status,Notes\n';
  } else if (type === 'finances') {
    data = dbAll('SELECT * FROM transactions');
    filename = 'transactions.csv';
    headers = 'ID,Date,Type,Category,Amount,Description,Payment Method\n';
  } else {
    return res.status(404).send('Not found');
  }
  
  let csv = headers;
  data.forEach(row => {
    csv += Object.values(row).join(',') + '\n';
  });
  
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
  res.send(csv);
});

// Search routes (keep existing)
app.get('/search', requireLogin, (req, res) => {
  const query = req.query.q || '';
  if (!query) return res.json({ livestock: [], crops: [], transactions: [] });
  
  const searchTerm = `%${query}%`;
  const livestock = dbAll(`SELECT * FROM livestock WHERE tag LIKE ? OR species LIKE ? OR breed LIKE ? ORDER BY id DESC LIMIT 10`, [searchTerm, searchTerm, searchTerm]);
  const crops = dbAll(`SELECT * FROM crops WHERE field LIKE ? OR croptype LIKE ? ORDER BY id DESC LIMIT 10`, [searchTerm, searchTerm]);
  const transactions = dbAll(`SELECT * FROM transactions WHERE description LIKE ? OR category LIKE ? ORDER BY date DESC LIMIT 10`, [searchTerm, searchTerm]);
  
  res.json({ livestock, crops, transactions });
});

app.get('/livestock/search', requireLogin, (req, res) => {
  const query = req.query.q || '';
  if (!query) return res.json(dbAll('SELECT * FROM livestock ORDER BY id DESC'));
  
  const searchTerm = `%${query}%`;
  res.json(dbAll(`SELECT * FROM livestock WHERE tag LIKE ? OR species LIKE ? OR breed LIKE ? ORDER BY id DESC`, [searchTerm, searchTerm, searchTerm]));
});

app.get('/crops/search', requireLogin, (req, res) => {
  const query = req.query.q || '';
  if (!query) return res.json(dbAll('SELECT * FROM crops ORDER BY id DESC'));
  
  const searchTerm = `%${query}%`;
  res.json(dbAll(`SELECT * FROM crops WHERE field LIKE ? OR croptype LIKE ? ORDER BY id DESC`, [searchTerm, searchTerm]));
});

app.get('/finances/search', requireLogin, (req, res) => {
  const query = req.query.q || '';
  if (!query) return res.json(dbAll('SELECT * FROM transactions ORDER BY date DESC LIMIT 50'));
  
  const searchTerm = `%${query}%`;
  res.json(dbAll(`SELECT * FROM transactions WHERE description LIKE ? OR category LIKE ? OR type LIKE ? ORDER BY date DESC`, [searchTerm, searchTerm, searchTerm]));
});

app.get('/logout', (req, res) => {
  const userId = req.session.userId;
  req.session.destroy();
  res.redirect('/login');
});

// Start server
initDB().then(() => {
  app.listen(PORT, () => {
    console.log(`\n✅ Server running at: http://localhost:${PORT}`);
    console.log(`📋 Login with: admin / admin123\n`);
  });
}).catch(err => {
  console.error('Failed to initialize database:', err);
});


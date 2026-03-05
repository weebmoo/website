require('dotenv').config();

const path = require('path');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const express = require('express');
const helmet = require('helmet');
const methodOverride = require('method-override');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const { nanoid } = require('nanoid');
const db = require('./config/db');
const ProviderService = require('./services/providerService');
const { generateCaptcha } = require('./utils/captcha');
const { requireAuth, requireAdmin } = require('./middleware/auth');

const app = express();
const provider = new ProviderService({
  name: process.env.PROVIDER_NAME || 'Yoxok',
  apiUrl: process.env.PROVIDER_API_URL || 'https://yoxok.com/api/v2',
  apiKey: process.env.PROVIDER_API_KEY || ''
});

const sessionStore = new MySQLStore({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'smm_panel'
});

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '../views'));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.static(path.join(__dirname, '../public')));
app.use(session({
  secret: process.env.SESSION_SECRET || 'change_this_secret',
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: { httpOnly: true, sameSite: 'lax', secure: false, maxAge: 86400000 }
}));

app.use((req, res, next) => {
  res.locals.user = req.session.user;
  res.locals.flash = req.session.flash;
  delete req.session.flash;
  next();
});

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 });
const orderLimiter = rateLimit({ windowMs: 60 * 1000, limit: 5, message: 'Too many orders, try again in 1 minute.' });

app.get('/', async (req, res) => {
  const [[stats]] = await db.query('SELECT COUNT(*) AS totalUsers FROM users');
  res.render('home', { stats });
});

app.get('/register', (req, res) => {
  const captcha = generateCaptcha();
  req.session.captcha = captcha.answer;
  res.render('auth/register', { captcha: captcha.question });
});

app.post('/register', authLimiter, [
  body('name').trim().isLength({ min: 3, max: 50 }),
  body('email').isEmail(),
  body('password').isLength({ min: 6 }),
  body('captcha').trim().notEmpty()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).render('auth/register', { captcha: generateCaptcha().question, errors: errors.array() });
  if (req.body.captcha !== req.session.captcha) {
    req.session.flash = { type: 'danger', message: 'Captcha incorrect.' };
    return res.redirect('/register');
  }
  const hashed = await bcrypt.hash(req.body.password, 10);
  try {
    await db.query('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)', [req.body.name, req.body.email, hashed, 'user']);
    req.session.flash = { type: 'success', message: 'Account created. Please login.' };
    return res.redirect('/login');
  } catch (error) {
    req.session.flash = { type: 'danger', message: 'Email already exists.' };
    return res.redirect('/register');
  }
});

app.get('/login', (req, res) => res.render('auth/login'));

app.post('/login', authLimiter, [body('email').isEmail(), body('password').notEmpty()], async (req, res) => {
  const [rows] = await db.query('SELECT * FROM users WHERE email = ?', [req.body.email]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(req.body.password, user.password_hash))) {
    req.session.flash = { type: 'danger', message: 'Invalid credentials.' };
    return res.redirect('/login');
  }
  req.session.user = { id: user.id, email: user.email, name: user.name, role: user.role };
  return res.redirect(user.role === 'admin' ? '/admin' : '/dashboard');
});

app.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

app.get('/forgot-password', (req, res) => res.render('auth/forgot-password'));
app.post('/forgot-password', async (req, res) => {
  const token = nanoid(40);
  await db.query('UPDATE users SET reset_token = ?, reset_expires_at = DATE_ADD(NOW(), INTERVAL 30 MINUTE) WHERE email = ?', [token, req.body.email]);
  req.session.flash = { type: 'info', message: `Reset token (demo): ${token}` };
  res.redirect('/reset-password');
});

app.get('/reset-password', (req, res) => res.render('auth/reset-password'));
app.post('/reset-password', async (req, res) => {
  const [rows] = await db.query('SELECT * FROM users WHERE reset_token = ? AND reset_expires_at > NOW()', [req.body.token]);
  if (!rows[0]) {
    req.session.flash = { type: 'danger', message: 'Invalid/expired token.' };
    return res.redirect('/reset-password');
  }
  const hashed = await bcrypt.hash(req.body.password, 10);
  await db.query('UPDATE users SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL WHERE id = ?', [hashed, rows[0].id]);
  req.session.flash = { type: 'success', message: 'Password updated.' };
  res.redirect('/login');
});

app.get('/dashboard', requireAuth, async (req, res) => {
  const [[user]] = await db.query('SELECT id, name, email, balance FROM users WHERE id = ?', [req.session.user.id]);
  const [orders] = await db.query('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 10', [req.session.user.id]);
  res.render('user/dashboard', { user, orders });
});

app.get('/services', requireAuth, async (req, res) => {
  const [services] = await db.query('SELECT * FROM services WHERE is_active = 1 ORDER BY category, name');
  res.render('user/services', { services });
});

app.get('/orders/new', requireAuth, async (req, res) => {
  const [services] = await db.query('SELECT * FROM services WHERE is_active = 1 ORDER BY name');
  res.render('user/new-order', { services });
});

app.post('/orders', requireAuth, orderLimiter, [
  body('service_id').isInt({ min: 1 }),
  body('link').isURL({ protocols: ['http', 'https'], require_protocol: true }),
  body('quantity').isInt({ min: 1 })
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    req.session.flash = { type: 'danger', message: 'Invalid order data.' };
    return res.redirect('/orders/new');
  }

  const [[service]] = await db.query('SELECT * FROM services WHERE id = ? AND is_active = 1', [req.body.service_id]);
  if (!service) {
    req.session.flash = { type: 'danger', message: 'Service not found.' };
    return res.redirect('/orders/new');
  }

  const quantity = Number(req.body.quantity);
  if (quantity < service.min_quantity || quantity > service.max_quantity) {
    req.session.flash = { type: 'danger', message: `Quantity must be between ${service.min_quantity} and ${service.max_quantity}.` };
    return res.redirect('/orders/new');
  }

  const totalPrice = (service.selling_price / 1000) * quantity;
  const [[user]] = await db.query('SELECT * FROM users WHERE id = ?', [req.session.user.id]);
  if (Number(user.balance) < totalPrice) {
    req.session.flash = { type: 'danger', message: 'Insufficient balance.' };
    return res.redirect('/add-funds');
  }

  try {
    const providerResponse = await provider.createOrder({ service: service.provider_service_id, link: req.body.link, quantity });
    await db.query('START TRANSACTION');
    await db.query('UPDATE users SET balance = balance - ? WHERE id = ?', [totalPrice, user.id]);
    await db.query(
      'INSERT INTO orders (user_id, service_id, provider_order_id, link, quantity, price, status, provider_payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [user.id, service.id, providerResponse.order || null, req.body.link, quantity, totalPrice, 'Pending', JSON.stringify(providerResponse)]
    );
    await db.query('COMMIT');
    req.session.flash = { type: 'success', message: 'Order submitted successfully.' };
  } catch (error) {
    await db.query('ROLLBACK');
    await db.query('INSERT INTO api_logs (provider_name, endpoint, request_body, response_body, status) VALUES (?, ?, ?, ?, ?)', [
      provider.name,
      provider.apiUrl,
      JSON.stringify(req.body),
      JSON.stringify({ message: error.message }),
      'error'
    ]);
    req.session.flash = { type: 'danger', message: 'Provider order failed.' };
  }

  return res.redirect('/orders/history');
});

app.get('/orders/history', requireAuth, async (req, res) => {
  const [orders] = await db.query(
    'SELECT o.*, s.name AS service_name FROM orders o JOIN services s ON s.id = o.service_id WHERE o.user_id = ? ORDER BY o.created_at DESC',
    [req.session.user.id]
  );
  res.render('user/order-history', { orders });
});

app.get('/add-funds', requireAuth, (req, res) => res.render('user/add-funds'));
app.post('/add-funds', requireAuth, [body('amount').isFloat({ min: 1 })], async (req, res) => {
  const amount = Number(req.body.amount);
  await db.query('INSERT INTO payments (user_id, amount, method, status, notes) VALUES (?, ?, ?, ?, ?)', [req.session.user.id, amount, req.body.method || 'manual', 'Pending', 'Waiting gateway callback']);
  req.session.flash = { type: 'info', message: 'Payment created. Integrate your payment gateway callback to auto-approve.' };
  res.redirect('/dashboard');
});

app.get('/admin', requireAdmin, async (req, res) => {
  const [[stats]] = await db.query('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM orders) AS orders, (SELECT SUM(balance) FROM users) AS liabilities');
  res.render('admin/dashboard', { stats });
});

app.get('/admin/users', requireAdmin, async (req, res) => {
  const [users] = await db.query('SELECT id, name, email, balance, role, created_at FROM users ORDER BY created_at DESC');
  res.render('admin/users', { users });
});

app.post('/admin/users/:id/balance', requireAdmin, [body('amount').isFloat()], async (req, res) => {
  await db.query('UPDATE users SET balance = balance + ? WHERE id = ?', [Number(req.body.amount), req.params.id]);
  res.redirect('/admin/users');
});

app.get('/admin/services', requireAdmin, async (req, res) => {
  const [services] = await db.query('SELECT * FROM services ORDER BY updated_at DESC');
  res.render('admin/services', { services });
});

app.post('/admin/services/sync', requireAdmin, async (req, res) => {
  const services = await provider.fetchServices();
  for (const service of services) {
    const baseRate = Number(service.rate);
    const markupPercent = Number(process.env.DEFAULT_MARKUP_PERCENT || 30);
    const sellingPrice = baseRate * (1 + markupPercent / 100);

    await db.query(
      `INSERT INTO services (provider_service_id, name, category, provider_rate, selling_price, min_quantity, max_quantity, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE name = VALUES(name), category = VALUES(category), provider_rate = VALUES(provider_rate), min_quantity = VALUES(min_quantity), max_quantity = VALUES(max_quantity)`,
      [service.service, service.name, service.category || 'General', baseRate, sellingPrice, service.min, service.max]
    );
  }
  req.session.flash = { type: 'success', message: 'Services synced from provider API.' };
  res.redirect('/admin/services');
});

app.post('/admin/services/:id/price', requireAdmin, [body('selling_price').isFloat({ min: 0.0001 })], async (req, res) => {
  await db.query('UPDATE services SET selling_price = ? WHERE id = ?', [Number(req.body.selling_price), req.params.id]);
  res.redirect('/admin/services');
});

app.get('/admin/orders', requireAdmin, async (req, res) => {
  const [orders] = await db.query('SELECT o.*, u.email, s.name AS service_name FROM orders o JOIN users u ON u.id = o.user_id JOIN services s ON s.id = o.service_id ORDER BY o.created_at DESC LIMIT 500');
  res.render('admin/orders', { orders });
});

app.post('/admin/orders/:id/cancel', requireAdmin, async (req, res) => {
  await db.query('UPDATE orders SET status = ? WHERE id = ?', ['Canceled by admin', req.params.id]);
  res.redirect('/admin/orders');
});

app.get('/admin/api-logs', requireAdmin, async (req, res) => {
  const [logs] = await db.query('SELECT * FROM api_logs ORDER BY created_at DESC LIMIT 300');
  res.render('admin/api-logs', { logs });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send('Internal Server Error');
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`SMM panel running on http://localhost:${port}`);
});

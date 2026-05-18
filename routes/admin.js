const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../db');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'netking_secret_key';

function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authorization token required' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (payload.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    req.user = payload;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

router.post('/customers', requireAdmin, async (req, res) => {
  const { name, email, password, phone, service_type, address, city, user_id } = req.body;
  if (!name || !email || !password || !service_type) {
    return res.status(400).json({ error: 'Name, email, password, and service_type are required' });
  }
  try {
    const hash = bcrypt.hashSync(password, 10);
    const result = await pool.query(
      `INSERT INTO users (name, email, password, phone, role, service_type, address, city, user_id)
       VALUES ($1,$2,$3,$4,'customer',$5,$6,$7,$8)
       RETURNING id, name, email, phone, role, service_type, address, city, user_id, created_at`,
      [name, email, hash, phone || null, service_type, address || null, city || null, user_id || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Email already exists' });
    res.status(500).json({ error: err.message });
  }
});

router.get('/customers', requireAdmin, async (req, res) => {
  try {
    const { service_type } = req.query;
    let query = `
      WITH prod AS (
        SELECT customer_id, SUM(price * quantity) AS total_products
        FROM customer_products
        GROUP BY customer_id
      ), sub AS (
        SELECT customer_id, SUM(amount) AS total_subscriptions
        FROM customer_subscriptions
        GROUP BY customer_id
      ), pay AS (
        SELECT customer_id, SUM(amount) AS total_paid
        FROM payments
        GROUP BY customer_id
      )
      SELECT u.id, u.name, u.email, u.phone, u.service_type, u.address, u.city, u.user_id, u.created_at,
             COALESCE(prod.total_products,0) + COALESCE(sub.total_subscriptions,0) AS total_amount,
             COALESCE(pay.total_paid,0) AS paid_amount,
             (COALESCE(prod.total_products,0) + COALESCE(sub.total_subscriptions,0) - COALESCE(pay.total_paid,0)) AS balance_amount
      FROM users u
      LEFT JOIN prod ON prod.customer_id = u.id
      LEFT JOIN sub ON sub.customer_id = u.id
      LEFT JOIN pay ON pay.customer_id = u.id
      WHERE u.role = 'customer'
    `;
    const params = [];
    
    if (service_type) {
      if (service_type === 'Broadband' || service_type === 'CC Camera') {
        query += " AND (u.service_type = $1 OR u.service_type = 'Both')";
        params.push(service_type);
      } else {
        query += " AND u.service_type = $1";
        params.push(service_type);
      }
    }
    
    query += " ORDER BY u.created_at DESC";
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single customer summary (with balance)
// Customer self-profile (used by customer panel)
router.get('/customers/me', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'Token required' });
  try {
    const payload = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
    const [userRes, productsRes, complaintsRes, subscriptionsRes] = await Promise.all([
      pool.query('SELECT id, name, email, phone, service_type, address, city, user_id, created_at FROM users WHERE id=$1', [payload.id]),
      pool.query(
        `SELECT cp.id, p.name AS product_name, p.description, cp.quantity, cp.price, (cp.quantity*cp.price) AS total, cp.created_at, cp.serial_number, cp.vendor_code
         FROM customer_products cp JOIN products p ON p.id=cp.product_id WHERE cp.customer_id=$1 ORDER BY cp.created_at DESC`,
        [payload.id]
      ),
      pool.query('SELECT * FROM complaints WHERE customer_id=$1 ORDER BY created_at DESC', [payload.id]),
      pool.query('SELECT * FROM customer_subscriptions WHERE customer_id=$1 ORDER BY created_at DESC', [payload.id]),
    ]);
    res.json({
      ...userRes.rows[0],
      products: productsRes.rows,
      complaints: complaintsRes.rows,
      subscriptions: subscriptionsRes.rows
    });
  } catch (err) {
    res.status(401).json({ error: 'Invalid token' });
  }
});

router.get('/customers/:id', requireAdmin, async (req, res) => {
  try {
    const query = `
      SELECT u.id, u.name, u.email, u.phone, u.service_type, u.address, u.city, u.user_id, u.created_at,
             (COALESCE(cp.total_products, 0) + COALESCE(cs.total_subscriptions, 0))::numeric(10,2) AS total_amount,
             COALESCE(p.total_paid, 0)::numeric(10,2) AS paid_amount,
             (COALESCE(cp.total_products, 0) + COALESCE(cs.total_subscriptions, 0) - COALESCE(p.total_paid, 0))::numeric(10,2) AS balance_amount
      FROM users u
      LEFT JOIN (
        SELECT customer_id, SUM(price * quantity) AS total_products
        FROM customer_products
        GROUP BY customer_id
      ) cp ON cp.customer_id = u.id
      LEFT JOIN (
        SELECT customer_id, SUM(amount) AS total_subscriptions
        FROM customer_subscriptions
        GROUP BY customer_id
      ) cs ON cs.customer_id = u.id
      LEFT JOIN (
        SELECT customer_id, SUM(amount) AS total_paid
        FROM payments
        GROUP BY customer_id
      ) p ON p.customer_id = u.id
      WHERE u.id = $1 AND u.role = 'customer'
    `;
    const result = await pool.query(query, [req.params.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Customer not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update customer password
router.put('/customers/:customerId/password', requireAdmin, async (req, res) => {
  const { customerId } = req.params;
  const { password } = req.body;
  if (!password) {
    return res.status(400).json({ error: 'Password is required' });
  }
  try {
    const hash = bcrypt.hashSync(password, 10);
    const result = await pool.query(
      'UPDATE users SET password = $1 WHERE id = $2 AND role = $3 RETURNING id',
      [hash, customerId, 'customer']
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Customer not found' });
    }
    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});




// Delete customer
router.delete('/customers/:id', requireAdmin, async (req, res) => {
  try {
    await pool.query('DELETE FROM users WHERE id = $1 AND role = $2', [req.params.id, 'customer']);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});



router.post('/products', requireAdmin, async (req, res) => {
  const { name, description, price } = req.body;
  if (!name || price == null) {
    return res.status(400).json({ error: 'Product name and price are required' });
  }

  try {
    const result = await pool.query(
      'INSERT INTO products (name, description, price) VALUES ($1, $2, $3) RETURNING id, name, description, price, created_at',
      [name, description || null, price]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/products', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, description, price, created_at FROM products ORDER BY created_at DESC'
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/customers/:customerId/products', requireAdmin, async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  const { productId, quantity = 1, price, serialNumber, vendorCode } = req.body;

  try {
    const product = await pool.query('SELECT price FROM products WHERE id = $1', [productId]);
    if (product.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const finalPrice = price !== undefined ? price : product.rows[0].price;
    
    const result = await pool.query(
      'INSERT INTO customer_products (customer_id, product_id, quantity, price, serial_number, vendor_code) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, customer_id, product_id, quantity, price, serial_number, vendor_code, created_at',
      [customerId, productId, quantity, finalPrice, serialNumber, vendorCode]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/customers/:customerId/products', requireAdmin, async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  if (!customerId) return res.status(400).json({ error: 'Invalid customer ID' });

  try {
    const result = await pool.query(
      `SELECT cp.id, cp.customer_id, cp.product_id, p.name AS product_name, p.description AS product_description,
              cp.quantity, cp.price, (cp.quantity * cp.price) AS total_amount, cp.created_at, cp.serial_number, cp.vendor_code
       FROM customer_products cp
       JOIN products p ON p.id = cp.product_id
       WHERE cp.customer_id = $1
       ORDER BY cp.created_at DESC`,
      [customerId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete customer product assignment
router.delete('/customer-products/:id', requireAdmin, async (req, res) => {
  try {
    await pool.query('DELETE FROM customer_products WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/customers/:customerId/payments', requireAdmin, async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  const { amount, note } = req.body;
  if (!customerId || amount == null) {
    return res.status(400).json({ error: 'Customer ID and payment amount are required' });
  }

  try {
    const customer = await pool.query('SELECT id FROM users WHERE id = $1 AND role = $2', [customerId, 'customer']);
    if (!customer.rows.length) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    const result = await pool.query(
      'INSERT INTO payments (customer_id, amount, note) VALUES ($1, $2, $3) RETURNING id, customer_id, amount, note, paid_at',
      [customerId, amount, note || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/customers/:customerId/payments', requireAdmin, async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  if (!customerId) return res.status(400).json({ error: 'Invalid customer ID' });
  try {
    const result = await pool.query(
      'SELECT id, amount, note, paid_at AS created_at FROM payments WHERE customer_id = $1 ORDER BY paid_at DESC',
      [customerId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/dashboard', requireAdmin, async (req, res) => {
  try {
    const totalPaymentsResult = await pool.query('SELECT COALESCE(SUM(amount), 0)::numeric(10,2) AS total_payments FROM payments');
    const totalAssignedResult = await pool.query(`
      SELECT COALESCE(SUM(total), 0)::numeric(10,2) AS total_assigned FROM (
        SELECT SUM(price * quantity) AS total FROM customer_products
        UNION ALL
        SELECT SUM(amount) AS total FROM customer_subscriptions
      ) combined
    `);

    const balancesResult = await pool.query(`
      SELECT u.id AS customer_id,
             u.name,
             u.email,
             COALESCE(cp.total_products, 0)::numeric(10,2) + COALESCE(cs.total_subscriptions, 0)::numeric(10,2) AS total_assigned,
             COALESCE(p.total_paid, 0)::numeric(10,2) AS total_paid,
             (COALESCE(cp.total_products, 0) + COALESCE(cs.total_subscriptions, 0) - COALESCE(p.total_paid, 0))::numeric(10,2) AS remaining_balance
      FROM users u
      LEFT JOIN (
        SELECT customer_id, SUM(price * quantity) AS total_products
        FROM customer_products
        GROUP BY customer_id
      ) cp ON cp.customer_id = u.id
      LEFT JOIN (
        SELECT customer_id, SUM(amount) AS total_subscriptions
        FROM customer_subscriptions
        GROUP BY customer_id
      ) cs ON cs.customer_id = u.id
      LEFT JOIN (
        SELECT customer_id, SUM(amount) AS total_paid
        FROM payments
        GROUP BY customer_id
      ) p ON p.customer_id = u.id
      WHERE u.role = 'customer'
      ORDER BY u.name
    `);

    res.json({
      totalPayments: totalPaymentsResult.rows[0].total_payments,
      totalAssigned: totalAssignedResult.rows[0].total_assigned,
      balances: balancesResult.rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/payments-summary', requireAdmin, async (req, res) => {
  try {
    const query = `
      SELECT u.id AS id,
             u.name AS "customerName",
             u.phone AS mobile,
             u.city,
             u.service_type AS service,
             COALESCE(cp.total_products, 0)::numeric(10,2) + COALESCE(cs.total_subscriptions, 0)::numeric(10,2) AS "totalAmount",
             COALESCE(p.total_paid, 0)::numeric(10,2) AS "paidAmount",
             (COALESCE(cp.total_products, 0) + COALESCE(cs.total_subscriptions, 0) - COALESCE(p.total_paid, 0))::numeric(10,2) AS "balanceAmount",
             COALESCE(p.history, '[]'::json) AS "paymentHistory"
      FROM users u
      LEFT JOIN (
        SELECT customer_id, SUM(price * quantity) AS total_products
        FROM customer_products
        GROUP BY customer_id
      ) cp ON cp.customer_id = u.id
      LEFT JOIN (
        SELECT customer_id, SUM(amount) AS total_subscriptions
        FROM customer_subscriptions
        GROUP BY customer_id
      ) cs ON cs.customer_id = u.id
      LEFT JOIN (
        SELECT customer_id, SUM(amount) AS total_paid,
               json_agg(
                 json_build_object(
                   'id', id,
                   'amount', amount,
                   'method', COALESCE(note, 'Cash'),
                   'date', TO_CHAR(paid_at, 'YYYY-MM-DD')
                 ) ORDER BY paid_at ASC
               ) AS history
        FROM payments
        GROUP BY customer_id
      ) p ON p.customer_id = u.id
      WHERE u.role = 'customer'
      ORDER BY u.created_at DESC
    `;
    const result = await pool.query(query);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Subscription Plans ────────────────────────────────────────────────────

// Create subscription plan
router.post('/subscription-plans', requireAdmin, async (req, res) => {
  const { name, service_type, description, duration_months, price, features } = req.body;
  if (!name || !service_type || !duration_months || !price) {
    return res.status(400).json({ error: 'Name, service type, duration, and price are required' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO subscription_plans (name, service_type, description, duration_months, price, features)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [name, service_type, description || null, duration_months, price, features || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get all subscription plans
router.get('/subscription-plans', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM subscription_plans WHERE is_active = TRUE ORDER BY service_type, price'
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update subscription plan
router.patch('/subscription-plans/:id', requireAdmin, async (req, res) => {
  const { name, description, duration_months, price, features, is_active } = req.body;
  try {
    const result = await pool.query(
      `UPDATE subscription_plans
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           duration_months = COALESCE($3, duration_months),
           price = COALESCE($4, price),
           features = COALESCE($5, features),
           is_active = COALESCE($6, is_active)
       WHERE id = $7 RETURNING *`,
      [name, description, duration_months, price, features, is_active, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Plan not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete subscription plan
router.delete('/subscription-plans/:id', requireAdmin, async (req, res) => {
  try {
    await pool.query('DELETE FROM subscription_plans WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Assign subscription to customer
router.post('/customers/:customerId/subscription', requireAdmin, async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  const { plan_id, start_date, end_date, amount, auto_renew, notes } = req.body;
  if (!customerId || !start_date || !end_date || !amount) {
    return res.status(400).json({ error: 'Customer, dates, and amount are required' });
  }
  try {
    const customer = await pool.query('SELECT id FROM users WHERE id = $1 AND role = $2', [customerId, 'customer']);
    if (!customer.rows.length) return res.status(404).json({ error: 'Customer not found' });

    let plan_name = 'Custom Plan';
    if (plan_id) {
      const plan = await pool.query('SELECT name FROM subscription_plans WHERE id = $1', [plan_id]);
      if (plan.rows.length) plan_name = plan.rows[0].name;
    }

    const result = await pool.query(
      `INSERT INTO customer_subscriptions (customer_id, plan_id, plan_name, start_date, end_date, amount, auto_renew, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [customerId, plan_id || null, plan_name, start_date, end_date, amount, auto_renew || false, notes || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get customer subscriptions
router.get('/customers/:customerId/subscription', requireAdmin, async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  if (!customerId) return res.status(400).json({ error: 'Invalid customer ID' });
  try {
    const result = await pool.query(
      'SELECT * FROM customer_subscriptions WHERE customer_id = $1 ORDER BY created_at DESC',
      [customerId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update customer subscription status
router.patch('/customer-subscriptions/:id', requireAdmin, async (req, res) => {
  const { status, end_date, auto_renew, notes } = req.body;
  try {
    const result = await pool.query(
      `UPDATE customer_subscriptions
       SET status = COALESCE($1, status),
           end_date = COALESCE($2, end_date),
           auto_renew = COALESCE($3, auto_renew),
           notes = COALESCE($4, notes),
           updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [status, end_date, auto_renew, notes, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Subscription not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete customer subscription
router.delete('/customer-subscriptions/:id', requireAdmin, async (req, res) => {
  try {
    await pool.query('DELETE FROM customer_subscriptions WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Complaints ────────────────────────────────────────────────────────────

// Customer raises a complaint (auth = customer token)
router.post('/complaints', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'Token required' });
  try {
    const payload = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
    const { subject, description, priority } = req.body;
    if (!subject) return res.status(400).json({ error: 'Subject is required' });
    const result = await pool.query(
      `INSERT INTO complaints (customer_id, subject, description, priority)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [payload.id, subject, description || null, priority || 'medium']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: list all complaints
router.get('/complaints', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.*, u.name AS customer_name, u.phone AS customer_phone
       FROM complaints c JOIN users u ON u.id=c.customer_id
       ORDER BY c.created_at DESC`
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: update complaint — status, slot description, technician
router.patch('/complaints/:id', requireAdmin, async (req, res) => {
  const { status, slot_description, technician_name } = req.body;
  try {
    const result = await pool.query(
      `UPDATE complaints
       SET status = COALESCE($1, status),
           slot_description = COALESCE($2, slot_description),
           technician_name = COALESCE($3, technician_name),
           updated_at = NOW()
       WHERE id=$4 RETURNING *`,
      [status || null, slot_description || null, technician_name || null, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Complaint not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Staff ──────────────────────────────────────────────────────────────────

router.post('/staff', requireAdmin, async (req, res) => {
  const { name, role, mobile } = req.body;
  if (!name || !role) return res.status(400).json({ error: 'Name and role are required' });
  try {
    const result = await pool.query(
      'INSERT INTO staff (name, role, mobile) VALUES ($1, $2, $3) RETURNING *',
      [name, role, mobile || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/staff', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM staff ORDER BY name');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/staff/:id', requireAdmin, async (req, res) => {
  try {
    await pool.query('DELETE FROM staff WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Attendance ─────────────────────────────────────────────────────────────

router.post('/attendance', requireAdmin, async (req, res) => {
  const { staffId, date, status, checkIn, checkOut } = req.body;
  if (!staffId || !date || !status) return res.status(400).json({ error: 'staffId, date, and status are required' });
  try {
    const result = await pool.query(
      `INSERT INTO attendance (staff_id, date, status, check_in, check_out)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (staff_id, date) DO UPDATE
         SET status = EXCLUDED.status,
             check_in = EXCLUDED.check_in,
             check_out = EXCLUDED.check_out
       RETURNING *`,
      [staffId, date, status, checkIn || null, checkOut || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/attendance', requireAdmin, async (req, res) => {
  const { date } = req.query;
  if (!date) return res.status(400).json({ error: 'date query param required' });
  try {
    const result = await pool.query(
      `SELECT a.*, s.name, s.role, s.mobile
       FROM attendance a
       JOIN staff s ON s.id = a.staff_id
       WHERE a.date = $1
       ORDER BY s.name`,
      [date]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

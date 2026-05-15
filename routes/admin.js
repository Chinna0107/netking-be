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
  const { name, email, password, phone } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required' });
  }

  try {
    const hash = bcrypt.hashSync(password, 10);
    const result = await pool.query(
      'INSERT INTO users (name, email, password, phone, role) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, email, phone, role, created_at',
      [name, email, hash, phone || null, 'customer']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Customer with this email already exists' });
    }
    res.status(500).json({ error: err.message });
  }
});

router.get('/customers', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, name, email, phone, created_at FROM users WHERE role = 'customer' ORDER BY created_at DESC"
    );
    res.json(result.rows);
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
  const { productId, quantity } = req.body;
  if (!customerId || !productId || !quantity) {
    return res.status(400).json({ error: 'Customer, product, and quantity are required' });
  }

  try {
    const customer = await pool.query('SELECT id FROM users WHERE id = $1 AND role = $2', [customerId, 'customer']);
    if (!customer.rows.length) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    const product = await pool.query('SELECT id, price FROM products WHERE id = $1', [productId]);
    if (!product.rows.length) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const price = product.rows[0].price;
    const result = await pool.query(
      'INSERT INTO customer_products (customer_id, product_id, quantity, price) VALUES ($1, $2, $3, $4) RETURNING id, customer_id, product_id, quantity, price, created_at',
      [customerId, productId, quantity, price]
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
              cp.quantity, cp.price, (cp.quantity * cp.price) AS total_amount, cp.created_at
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

router.get('/dashboard', requireAdmin, async (req, res) => {
  try {
    const totalPaymentsResult = await pool.query('SELECT COALESCE(SUM(amount), 0)::numeric(10,2) AS total_payments FROM payments');
    const totalAssignedResult = await pool.query('SELECT COALESCE(SUM(price * quantity), 0)::numeric(10,2) AS total_assigned FROM customer_products');

    const balancesResult = await pool.query(`
      SELECT u.id AS customer_id,
             u.name,
             u.email,
             COALESCE(cp.total_assigned, 0)::numeric(10,2) AS total_assigned,
             COALESCE(p.total_paid, 0)::numeric(10,2) AS total_paid,
             (COALESCE(cp.total_assigned, 0) - COALESCE(p.total_paid, 0))::numeric(10,2) AS remaining_balance
      FROM users u
      LEFT JOIN (
        SELECT customer_id, SUM(price * quantity) AS total_assigned
        FROM customer_products
        GROUP BY customer_id
      ) cp ON cp.customer_id = u.id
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

// Complaints/Tickets
router.post('/complaints', requireAdmin, async (req, res) => {
  const { customerId, title, description, priority } = req.body;
  if (!customerId || !title) {
    return res.status(400).json({ error: 'Customer ID and title are required' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO complaints (customer_id, title, description, priority, status) 
       VALUES ($1, $2, $3, $4, 'pending') 
       RETURNING id, customer_id, title, description, priority, status, created_at`,
      [customerId, title, description || null, priority || 'medium']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/complaints', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.id, c.customer_id, u.name AS customer_name, c.title, c.description, 
              c.priority, c.status, c.created_at, c.updated_at
       FROM complaints c
       JOIN users u ON u.id = c.customer_id
       ORDER BY c.created_at DESC`
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/complaints/:id/status', requireAdmin, async (req, res) => {
  const complaintId = parseInt(req.params.id, 10);
  const { status } = req.body;
  
  const validStatuses = ['pending', 'in-transit', 'processing', 'resolved'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: 'Invalid status. Must be: pending, in-transit, processing, or resolved' });
  }

  try {
    const result = await pool.query(
      `UPDATE complaints SET status = $1, updated_at = NOW() 
       WHERE id = $2 
       RETURNING id, customer_id, title, status, updated_at`,
      [status, complaintId]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Complaint not found' });
    }
    
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Customer-facing endpoints (no admin required)
router.get('/customers/:customerId/products-public', async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  if (!customerId) return res.status(400).json({ error: 'Invalid customer ID' });

  try {
    const result = await pool.query(
      `SELECT cp.id, p.name AS product_name, p.description, cp.quantity, cp.price, 
              (cp.quantity * cp.price) AS total_amount, cp.created_at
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

router.get('/customers/:customerId/payments-public', async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  if (!customerId) return res.status(400).json({ error: 'Invalid customer ID' });

  try {
    const result = await pool.query(
      `SELECT id, amount, note, paid_at FROM payments 
       WHERE customer_id = $1 
       ORDER BY paid_at DESC`,
      [customerId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/customers/:customerId/complaints-public', async (req, res) => {
  const customerId = parseInt(req.params.customerId, 10);
  if (!customerId) return res.status(400).json({ error: 'Invalid customer ID' });

  try {
    const result = await pool.query(
      `SELECT id, title, description, priority, status, created_at, updated_at 
       FROM complaints 
       WHERE customer_id = $1 
       ORDER BY created_at DESC`,
      [customerId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

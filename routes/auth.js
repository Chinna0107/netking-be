const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../db');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'netking_secret_key';

// Seed admin on first run
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(50) NOT NULL DEFAULT 'customer',
        name VARCHAR(255)
      )
    `);
    const exists = await pool.query("SELECT id FROM users WHERE email = 'admin@netking.in'");
    if (exists.rows.length === 0) {
      const hash = bcrypt.hashSync('Admin@123', 10);
      await pool.query(
        "INSERT INTO users (email, password, role, name) VALUES ($1, $2, 'admin', 'Admin')",
        ['admin@netking.in', hash]
      );
      console.log('✅ Admin user seeded');
    }
  } catch (err) {
    console.error('Seed error:', err.message);
  }
})();

// POST /api/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email/User ID and password required' });

  try {
    // Try login with email first, then user_id
    let result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      // Try user_id if email not found
      result = await pool.query('SELECT * FROM users WHERE user_id = $1', [email]);
    }
    
    const user = result.rows[0];
    if (!user || !bcrypt.compareSync(password, user.password))
      return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, role: user.role, name: user.name, email: user.email, user_id: user.user_id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;



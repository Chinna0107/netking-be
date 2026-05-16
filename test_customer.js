const pool = require('./db');

async function test() {
  const customerId = 5;
  const res = await pool.query('SELECT * FROM payments WHERE customer_id = $1', [customerId]);
  console.log(`Payments for customer ${customerId}:`, res.rows);
  
  const sumRes = await pool.query('SELECT SUM(amount) FROM payments WHERE customer_id = $1', [customerId]);
  console.log(`Sum of payments for customer ${customerId}:`, sumRes.rows[0]);

  const productsRes = await pool.query('SELECT * FROM customer_products WHERE customer_id = $1', [customerId]);
  console.log(`Products for customer ${customerId}:`, productsRes.rows);

  const subsRes = await pool.query('SELECT * FROM customer_subscriptions WHERE customer_id = $1', [customerId]);
  console.log(`Subscriptions for customer ${customerId}:`, subsRes.rows);

  pool.end();
}
test();

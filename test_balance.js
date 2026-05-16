const pool = require('./db');

async function test() {
  const query = `
      SELECT u.id, u.name, 
             COALESCE(cp.total_products, 0) AS total_products, 
             COALESCE(cs.total_subscriptions, 0) AS total_subscriptions, 
             (COALESCE(cp.total_products, 0) + COALESCE(cs.total_subscriptions, 0)) AS total_amount,
             COALESCE(p.total_paid, 0) AS paid_amount,
             (COALESCE(cp.total_products, 0) + COALESCE(cs.total_subscriptions, 0) - COALESCE(p.total_paid, 0)) AS balance_amount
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
  `;
  const res = await pool.query(query);
  console.log(res.rows);
  pool.end();
}
test();

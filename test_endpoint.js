const jwt = require('jsonwebtoken');
const http = require('http');
const token = jwt.sign({ role: 'admin', id: 1 }, process.env.JWT_SECRET || 'netking_secret_key');

http.get('http://localhost:3000/api/admin/customers/5/payments', {
  headers: { 'Authorization': 'Bearer ' + token }
}, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => console.log('Status:', res.statusCode, 'Body:', data));
});

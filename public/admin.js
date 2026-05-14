const loginSection = document.getElementById('login-section');
const dashboardSection = document.getElementById('dashboard-section');
const customerSection = document.getElementById('customer-section');
const productSection = document.getElementById('product-section');
const assignSection = document.getElementById('assign-section');
const paymentSection = document.getElementById('payment-section');
const listsSection = document.getElementById('lists-section');

const loginButton = document.getElementById('login-button');
const loginStatus = document.getElementById('login-status');

const customerName = document.getElementById('customer-name');
const customerEmail = document.getElementById('customer-email');
const customerPhone = document.getElementById('customer-phone');
const customerPassword = document.getElementById('customer-password');
const customerServiceType = document.getElementById('customer-service-type');
const addCustomerButton = document.getElementById('add-customer-button');
const customerStatus = document.getElementById('customer-status');

const productName = document.getElementById('product-name');
const productPrice = document.getElementById('product-price');
const productDescription = document.getElementById('product-description');
const addProductButton = document.getElementById('add-product-button');
const productStatus = document.getElementById('product-status');

const assignCustomer = document.getElementById('assign-customer');
const assignProduct = document.getElementById('assign-product');
const assignQuantity = document.getElementById('assign-quantity');
const assignButton = document.getElementById('assign-product-button');
const assignStatus = document.getElementById('assign-status');

const paymentCustomer = document.getElementById('payment-customer');
const paymentAmount = document.getElementById('payment-amount');
const paymentNote = document.getElementById('payment-note');
const recordPaymentButton = document.getElementById('record-payment-button');
const paymentStatus = document.getElementById('payment-status');

const balancesTable = document.getElementById('balances-table');
const customersTable = document.getElementById('customers-table');
const productsTable = document.getElementById('products-table');
const summaryAssigned = document.getElementById('summary-assigned');
const summaryPayments = document.getElementById('summary-payments');
const summaryRemaining = document.getElementById('summary-remaining');
const logoutButton = document.getElementById('logout-button');

let adminToken = null;
let currentSection = 'dashboard'; // Track current section

function showSections() {
  loginSection.classList.add('hidden');
  dashboardSection.classList.remove('hidden');
  customerSection.classList.remove('hidden');
  productSection.classList.remove('hidden');
  assignSection.classList.remove('hidden');
  paymentSection.classList.remove('hidden');
  listsSection.classList.remove('hidden');
  logoutButton.classList.remove('hidden');
}

// Save token and current section to localStorage
function saveState() {
  if (adminToken) {
    localStorage.setItem('adminToken', adminToken);
    localStorage.setItem('currentSection', currentSection);
  }
}

// Load token and restore session
function loadState() {
  const savedToken = localStorage.getItem('adminToken');
  const savedSection = localStorage.getItem('currentSection');
  if (savedToken) {
    adminToken = savedToken;
    currentSection = savedSection || 'dashboard';
    return true;
  }
  return false;
}

// Clear session
function clearState() {
  localStorage.removeItem('adminToken');
  localStorage.removeItem('currentSection');
  adminToken = null;
}

// Initialize on page load
window.addEventListener('DOMContentLoaded', async () => {
  if (loadState()) {
    try {
      // Verify token is still valid
      await fetchWithAuth('/api/admin/dashboard');
      showSections();
      await loadDashboard();
      await loadCustomerAndProductLists();
    } catch (err) {
      // Token expired or invalid
      clearState();
      loginSection.classList.remove('hidden');
    }
  }
});

// Logout handler
logoutButton.addEventListener('click', () => {
  clearState();
  location.reload();
});

async function fetchWithAuth(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
  const response = await fetch(url, { ...options, headers });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || response.statusText || 'Request failed');
  }
  return response.json();
}

async function loadDashboard() {
  try {
    const data = await fetchWithAuth('/api/admin/dashboard');
    summaryAssigned.textContent = `₹${parseFloat(data.totalAssigned).toFixed(2)}`;
    summaryPayments.textContent = `₹${parseFloat(data.totalPayments).toFixed(2)}`;
    const totalRemaining = data.balances.reduce((seed, item) => seed + parseFloat(item.remaining_balance), 0);
    summaryRemaining.textContent = `₹${totalRemaining.toFixed(2)}`;

    balancesTable.innerHTML = data.balances.map(item => `
      <tr>
        <td>${item.name || item.email}</td>
        <td>₹${parseFloat(item.total_assigned).toFixed(2)}</td>
        <td>₹${parseFloat(item.total_paid).toFixed(2)}</td>
        <td>₹${parseFloat(item.remaining_balance).toFixed(2)}</td>
      </tr>
    `).join('');
  } catch (err) {
    console.error(err);
  }
}

async function loadCustomerAndProductLists() {
  try {
    const [customers, products] = await Promise.all([
      fetchWithAuth('/api/admin/customers'),
      fetchWithAuth('/api/admin/products'),
    ]);

    assignCustomer.innerHTML = customers.map(c => `<option value="${c.id}">${c.name} (${c.email})</option>`).join('');
    paymentCustomer.innerHTML = assignCustomer.innerHTML;

    assignProduct.innerHTML = products.map(p => `<option value="${p.id}">${p.name} - ₹${parseFloat(p.price).toFixed(2)}</option>`).join('');

    customersTable.innerHTML = customers.map(c => `
      <tr>
        <td>${c.name}</td>
        <td>${c.email}</td>
        <td>${c.phone || '-'}</td>
        <td>${c.service_type || '-'}</td>
        <td>${new Date(c.created_at).toLocaleDateString()}</td>
      </tr>
    `).join('');

    productsTable.innerHTML = products.map(p => `
      <tr>
        <td>${p.name}</td>
        <td>₹${parseFloat(p.price).toFixed(2)}</td>
        <td>${p.description || '-'}</td>
      </tr>
    `).join('');
  } catch (err) {
    console.error(err);
  }
}

loginButton.addEventListener('click', async () => {
  loginStatus.textContent = 'Signing in...';
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value.trim();
  try {
    const data = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }).then(res => {
      if (!res.ok) return res.json().then(err => { throw new Error(err.error || res.statusText); });
      return res.json();
    });
    if (data.role !== 'admin') {
      throw new Error('You must login as an admin account');
    }
    adminToken = data.token;
    saveState(); // Save token to localStorage
    loginStatus.textContent = 'Logged in successfully';
    showSections();
    await loadDashboard();
    await loadCustomerAndProductLists();
  } catch (err) {
    loginStatus.textContent = `Login failed: ${err.message}`;
  }
});

addCustomerButton.addEventListener('click', async () => {
  customerStatus.textContent = 'Saving customer...';
  try {
    await fetchWithAuth('/api/admin/customers', {
      method: 'POST',
      body: JSON.stringify({
        name: customerName.value.trim(),
        email: customerEmail.value.trim(),
        phone: customerPhone.value.trim(),
        password: customerPassword.value.trim(),
        service_type: customerServiceType.value,
      }),
    });
    customerStatus.textContent = 'Customer added successfully';
    customerName.value = '';
    customerEmail.value = '';
    customerPhone.value = '';
    customerPassword.value = '';
    customerServiceType.value = 'Broadband';
    saveState(); // Save state after action
    await loadDashboard();
    await loadCustomerAndProductLists();
  } catch (err) {
    customerStatus.textContent = `Error: ${err.message}`;
  }
});

addProductButton.addEventListener('click', async () => {
  productStatus.textContent = 'Saving product...';
  try {
    await fetchWithAuth('/api/admin/products', {
      method: 'POST',
      body: JSON.stringify({
        name: productName.value.trim(),
        description: productDescription.value.trim(),
        price: parseFloat(productPrice.value),
      }),
    });
    productStatus.textContent = 'Product added successfully';
    productName.value = '';
    productDescription.value = '';
    productPrice.value = '';
    saveState(); // Save state after action
    await loadDashboard();
    await loadCustomerAndProductLists();
  } catch (err) {
    productStatus.textContent = `Error: ${err.message}`;
  }
});

assignButton.addEventListener('click', async () => {
  assignStatus.textContent = 'Assigning product...';
  try {
    await fetchWithAuth(`/api/admin/customers/${assignCustomer.value}/products`, {
      method: 'POST',
      body: JSON.stringify({
        productId: parseInt(assignProduct.value, 10),
        quantity: parseInt(assignQuantity.value, 10) || 1,
      }),
    });
    assignStatus.textContent = 'Product assigned successfully';
    assignQuantity.value = '1';
    saveState(); // Save state after action
    await loadDashboard();
  } catch (err) {
    assignStatus.textContent = `Error: ${err.message}`;
  }
});

recordPaymentButton.addEventListener('click', async () => {
  paymentStatus.textContent = 'Recording payment...';
  try {
    await fetchWithAuth(`/api/admin/customers/${paymentCustomer.value}/payments`, {
      method: 'POST',
      body: JSON.stringify({
        amount: parseFloat(paymentAmount.value),
        note: paymentNote.value.trim(),
      }),
    });
    paymentStatus.textContent = 'Payment recorded successfully';
    paymentAmount.value = '';
    paymentNote.value = '';
    saveState(); // Save state after action
    await loadDashboard();
  } catch (err) {
    paymentStatus.textContent = `Error: ${err.message}`;
  }
});

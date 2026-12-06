const catalog = new Map(), bag = new Map();
const $ = id => document.getElementById(id);
const money = cents => new Intl.NumberFormat('en-EG', { style: 'currency', currency: 'EGP', maximumFractionDigits: 2 }).format(cents / 100);
const make = (tag, label, className) => {
  const node = document.createElement(tag);
  if (label != null) node.textContent = label;
  if (className) node.className = className;
  return node;
};
let buying = false, trackingRequest = 0;
async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error ?? 'Something went wrong.');
    error.status = response.status;
    throw error;
  }
  return data;
}
function change(sku, delta) {
  if (buying) return;
  const p = catalog.get(sku);
  const next = (bag.get(sku) || 0) + delta;
  if (next > Math.min(10, p.stock)) return;
  if (next <= 0) bag.delete(sku);
  else bag.set(sku, next);
  render();
}
function render() {
  const productGrid = $('products'), cart = $('cart');
  const focusSku = document.activeElement?.dataset?.sku;
  const focusAction = document.activeElement?.dataset?.action;
  productGrid.replaceChildren();
  for (const p of catalog.values()) {
    const card = make('article', null, 'card');
    const art = make('div', null, 'art ' + p.id);
    art.setAttribute('aria-hidden', 'true');
    const info = make('div', null, 'card-info');
    const add = make('button', p.stock ? 'Add to bag' : 'Sold out');
    add.dataset.sku = p.id;
    add.dataset.action = 'add';
    add.setAttribute('aria-label', 'Add ' + p.name + ' to bag');
    add.disabled = buying || (bag.get(p.id) || 0) >= Math.min(p.stock, 10);
    add.onclick = () => change(p.id, 1);
    info.append(make('p', p.detail, 'card-detail'), make('h3', p.name), make('p', money(p.price), 'price'), add);
    card.append(art, info);
    productGrid.append(card);
  }
  cart.replaceChildren();
  let total = 0;
  for (const [sku, quantity] of bag) {
    const p = catalog.get(sku);
    if (!p) continue;
    total += p.price * quantity;
    const item = make('li'), qty = make('div', null, 'quantity');
    for (const [label, delta] of [['−', -1], ['+', 1]]) {
      const button = make('button', label);
      button.dataset.sku = sku;
      button.dataset.action = delta > 0 ? 'plus' : 'minus';
      button.setAttribute('aria-label', (delta > 0 ? 'Add one ' : 'Remove one ') + p.name);
      button.disabled = buying || (delta > 0 && quantity >= Math.min(p.stock, 10));
      button.onclick = () => change(sku, delta);
      if (delta > 0) qty.append(make('span', String(quantity)));
      qty.append(button);
    }
    item.append(make('span', p.name), qty);
    cart.append(item);
  }
  $('cart-empty').hidden = bag.size > 0;
  $('total').textContent = money(total);
  $('buy').disabled = buying || bag.size === 0;
  if (focusAction && focusSku) {
    const targets = [...document.querySelectorAll('button[data-action]')].filter(n => n.dataset.sku === focusSku && !n.disabled);
    (targets.find(n => n.dataset.action === focusAction) ?? targets[0])?.focus();
  }
}
async function loadCatalog() {
  try {
    const { products } = await api('/api/products');
    catalog.clear();
    for (const p of products) catalog.set(p.id, p);
    for (const [sku, count] of bag) {
      const left = catalog.get(sku)?.stock || 0;
      if (!left) bag.delete(sku);
      else if (left < count) bag.set(sku, left);
    }
    $('catalog-error').textContent = '';
  } catch { $('catalog-error').textContent = 'The collection could not load. Refresh to try again.'; }
  render();
}
function showOrder(order) {
  const stages = [['confirmed', 'Confirmed'], ['shipped', 'Shipped'], ['delivered', 'Delivered']];
  const current = stages.findIndex(([key]) => order.status === key), list = $('stages');
  list.replaceChildren();
  stages.forEach(([, label], index) => {
    const item = make('li', label, index <= current ? 'done' : '');
    if (index === current) item.setAttribute('aria-current', 'step');
    list.append(item);
  });
  const units = order.items.reduce((total, item) => total + item.quantity, 0);
  $('summary').textContent = units + (units === 1 ? ' print' : ' prints') + ' · ' + money(order.total) + ' · Last updated ' + new Date(order.updated_at).toLocaleString();
  $('tracking-message').textContent = 'Status: ' + stages[current][1];
  $('result').hidden = false;
}
$('buy').onclick = async () => {
  if (buying || !bag.size) return;
  buying = true;
  $('checkout-message').textContent = 'Placing demo order…';
  render();
  try {
    const order = await api('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [...bag].map(([productId, quantity]) => ({ productId, quantity })) }),
    });
    bag.clear();
    $('checkout-message').textContent = 'Demo order placed. Your tracking code is below.';
    trackingRequest++;
    $('code').value = order.id;
    showOrder(order);
    $('code').focus();
  } catch (error) {
    $('checkout-message').textContent = error.status === 409 ? error.message + ' Your bag was updated to match current stock.' : error.message;
  } finally {
    await loadCatalog();
    buying = false;
    render();
  }
};
$('track-form').onsubmit = async event => {
  event.preventDefault();
  const id = ++trackingRequest;
  const code = $('code').value.trim();
  $('result').hidden = true;
  $('tracking-message').textContent = 'Checking…';
  try {
    const order = await api('/api/orders/' + encodeURIComponent(code));
    if (id === trackingRequest) showOrder(order);
  } catch (error) { if (id === trackingRequest) $('tracking-message').textContent = error.message; }
};
loadCatalog();

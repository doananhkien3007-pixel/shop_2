(() => {
  const { products, emptyPage, emptyDrawer } = window.elanStore;
  const find = (selector, scope = document) => scope.querySelector(selector);
  const params = new URLSearchParams(location.search);
  const money = value => '£' + (value / 100).toFixed(2);
  const productUrl = product => 'product.html?piece=' + product.handle;
  const photo = product => product.photo;
  const selected = products.find(product => product.handle === params.get('piece'));
  if (selected?.detail && find('[data-product-section]')) find('main').innerHTML = selected.detail;
  if (selected) document.title = selected.title + ' · Élan';

  const page = find('#shopify-section-main:has([data-cart-page])');
  const drawer = find('#shopify-section-cart-drawer');
  const originalPage = page?.cloneNode(true);
  const originalDrawer = drawer.cloneNode(true);
  const storageKey = 'elan-bag-v1';
  let bag = {};
  let note = '';
  try { note = localStorage.getItem('elan-note') || ''; } catch {}
  try { bag = JSON.parse(localStorage.getItem(storageKey)) || bag; } catch {}
  const variants = new Map(products.flatMap(product =>
    product.variants.map(variant => [String(variant.id), { product, variant }])));
  const itemCount = () => Object.values(bag).reduce((a, b) => a + b, 0);

  for (const [id,n] of Object.entries(bag)) {
    if (!variants.get(id)?.variant.available || !Number.isSafeInteger(n) || n<1) delete bag[id];
  }
  function renderBag(isPage) {
    if (!itemCount()) return isPage ? emptyPage : emptyDrawer;
    const shell = (isPage ? originalPage : originalDrawer).cloneNode(true);
    const line = find('[data-cart-line]', shell);
    let total = 0;
    for (const [id, qty] of Object.entries(bag)) {
      const { product, variant } = variants.get(id);
      const row = line.cloneNode(true);
      row.dataset.lineKey = id + ':bag';
      const img = find('img', row);
      img.src = photo(product);
      img.alt = product.title;
      for (const link of row.querySelectorAll('.cart-item__media, .cart-item__title')) link.href = productUrl(product);
      find('.cart-item__title', row).textContent = product.title;
      find('.cart-item__variant', row).textContent = variant.title;
      find('[data-cart-qty-input]', row).defaultValue = qty;
      find('.cart-item__price span', row).textContent = money(product.price * qty);
      row.querySelectorAll('[aria-label]').forEach(el => el.ariaLabel = el.ariaLabel.replace(products[0].title, product.title));
      total += product.price * qty;
      line.before(row);
    }
    line.remove();
    const count = itemCount();
    if (isPage) find('[data-cart-page-count]', shell).textContent = '(' + count + ')';
    else {
      find('[data-cart-drawer]', shell).dataset.cartItemCount = count;
      find('.cart-drawer__title', shell).textContent = 'Your bag (' + count + ')';
    }
    find('[data-cart-note]', shell).textContent = note;
    find('[data-cart-subtotal]', shell).textContent = money(total) + ' GBP';
    return shell.outerHTML;
  }

  drawer.outerHTML = renderBag(false);
  if (page) page.outerHTML = renderBag(true);
  find('[data-cart-count]').textContent = itemCount();
  find('[data-cart-count]').hidden = !itemCount();

  function matches(product, term) {
    const query = term.trim().toLowerCase();
    return [product.title, product.type, product.color, 'new arrivals'].some(val => val.toLowerCase().includes(query));
  }

  const facets = find('[data-facets-form]');
  if (facets) {
    const categories = params.getAll('category');
    const q = params.get('q') || '';
    const sort = params.get('sort_by') || 'created-descending';
    const grid = find('.product-grid', facets);
    const sizes = params.getAll('size');
    const results = products.filter(p => (!sizes.length || p.variants.some(v => v.available && sizes.includes(v.size))) && (!categories.length || categories.includes(p.type)) && matches(p, q));
    if (sort.startsWith('price-')) results.sort((a,b) => (a.price - b.price) * (sort === 'price-descending' ? -1 : 1));
    find('select', facets).value = sort;
    facets.querySelectorAll('input[type=checkbox]').forEach(input => input.checked = params.getAll(input.name).includes(input.value));
    const title = q ? 'Results for “' + q + '”' : categories.join(' & ') || 'New arrivals';
    find('.collection-hero__title').textContent = title;
    find('.breadcrumbs__item:last-child span').textContent = title;
    find('[data-results-count]').textContent = results.length + (results.length === 1 ? ' piece' : ' pieces');
    grid.replaceChildren(...results.map(p => find('[data-product-handle="' + p.handle + '"]', grid)));
    if (!results.length) grid.innerHTML = '<div>No results. <a class="link-arrow" href="collection.html">View all</a></div>';
    if (q) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'q';
      input.value = q;
      facets.append(input);
    }
  }

  window.elanRequest = async (raw, options = {}) => {
    const url = new URL(raw, location.href);
    const section = url.searchParams.get('section_id');
    if (url.searchParams.get('view') === 'quick-view') {
      return new Response(products.find(p => p.handle === url.searchParams.get('piece')).quick);
    }
    if (section === 'predictive-search') {
      const hits = products.filter(p => matches(p, url.searchParams.get('q')));
      return new Response(hits.length ? '<div class="predictive-search__results product-grid product-grid--cols-4">' +
        hits.map(p => '<a href="' + productUrl(p) + '"><img width="320" height="400" src="' + photo(p) + '" alt="">' + p.title + '</a>').join('') + '</div>' : '');
    }
    if (url.pathname.endsWith('/bag.html.js')) return Response.json({item_count:itemCount()});
    if (section) return new Response(renderBag(section === 'main'));
    const data = options.body instanceof FormData
      ? {items: [{id: options.body.get('id'), quantity: Number(options.body.get('quantity'))}]}
      : JSON.parse(options.body || '{}');
    if (url.pathname.endsWith('/add.js')) {
      for (const {id, quantity} of data.items) {
        if (!variants.get(String(id))?.variant.available || !Number.isSafeInteger(Number(quantity)) || Number(quantity) < 1)
          return Response.json({description:'Please select an available size.'},{status:422});
        bag[id] = (bag[id] || 0) + Number(quantity);
      }
    } else if (url.pathname.endsWith('/change.js')) {
      const id = data.id.split(':')[0];
      if (!bag[id]) return new Response(null, {status: 422});
      if (data.quantity === 0) delete bag[id];
      else bag[id] = data.quantity;
    } else if (data.note != null) note = data.note;
    try { localStorage.setItem('elan-note', note); localStorage.setItem(storageKey, JSON.stringify(bag)); } catch {}
    return Response.json({item_count: itemCount()});
  };


  const checkoutStorageKey = 'elan-checkout-attempt';
  let checkoutInProgress = false;

  function savedCheckout() {
    try { return JSON.parse(sessionStorage.getItem(checkoutStorageKey)); }
    catch { return null; }
  }

  function saveCheckout(attempt) {
    try {
      if (attempt) sessionStorage.setItem(checkoutStorageKey, JSON.stringify(attempt));
      else sessionStorage.removeItem(checkoutStorageKey);
    } catch {}
  }

  function checkoutLines(items) {
    return Object.entries(items).map(([id, quantity]) => ({ id: Number(id), quantity }));
  }

  document.addEventListener('submit', async event => {
    const form = event.target;
    if (!form.matches('[data-cart-form]')) return;
    event.preventDefault();

    const button = event.submitter;
    const surface = form.closest('[data-cart-drawer], [data-cart-page]');
    if (button?.name !== 'checkout' || checkoutInProgress || surface?.ariaBusy === 'true') return;

    const alert = surface.querySelector('[data-cart-error]');
    alert.hidden = true;
    checkoutInProgress = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');

    try {
      const items = checkoutLines(bag);
      const orderNote = form.querySelector('[data-cart-note]')?.value ?? note;
      const fingerprint = JSON.stringify({ items, orderNote });
      let pending = savedCheckout();
      if (pending?.fingerprint !== fingerprint) {
        pending = { attempt: crypto.randomUUID(), fingerprint, items };
        saveCheckout(pending);
      }

      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, note: orderNote, attempt: pending.attempt }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (data.restart) saveCheckout(null);
        throw new Error(data.error || 'Checkout is unavailable. Please try again.');
      }
      if (typeof data.id !== 'string') {
        throw new Error('Could not open Stripe Checkout. Please try again.');
      }
      saveCheckout({ ...pending, id: data.id });
      if (data.completed) {
        location.assign('bag.html?' + new URLSearchParams({ session_id: data.id }));
        return;
      }
      if (!data.url || new URL(data.url).origin !== 'https://checkout.stripe.com') {
        throw new Error('Could not open Stripe Checkout. Please try again.');
      }
      location.assign(data.url);
    } catch (error) {
      alert.textContent = error.message === 'Failed to fetch'
        ? 'Could not reach checkout. Please check your connection and try again.'
        : error.message;
      alert.hidden = false;
    } finally {
      checkoutInProgress = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  });

  function clearPurchasedBag(sessionId) {
    const pending = savedCheckout();
    if (pending?.id !== sessionId) return;
    saveCheckout(null);
    try {
      // Preserve edits made in another tab while the customer was on Stripe.
      const storedBag = JSON.parse(localStorage.getItem(storageKey) || '{}');
      if (JSON.stringify(checkoutLines(storedBag)) !== JSON.stringify(pending.items)) return;
      if (JSON.stringify(checkoutLines(bag)) !== JSON.stringify(pending.items)) return;
      localStorage.removeItem(storageKey);
      localStorage.removeItem('elan-note');
    } catch { return; }
    bag = {};
    note = '';
    find('#shopify-section-cart-drawer').outerHTML = renderBag(false);
    find('#shopify-section-main').outerHTML = renderBag(true);
    find('#shopify-section-main').querySelectorAll('[data-reveal]').forEach(el => el.removeAttribute('data-reveal'));
    const count = find('[data-cart-count]');
    count.textContent = '0';
    count.hidden = true;
  }

  async function displayCheckoutResult() {
    const result = find('[data-checkout-result]');
    const sessionId = params.get('session_id');
    if (!result) return;
    if (params.get('checkout') === 'cancelled') {
      result.textContent = 'You returned from checkout. Your bag is still saved.';
      result.hidden = false;
      history.replaceState(null, '', location.pathname);
    }
    if (!sessionId) return;

    result.hidden = false;
    result.textContent = 'Checking your payment…';
    try {
      const statusUrl = '/api/checkout?' + new URLSearchParams({ session_id: sessionId });
      let status;
      // The customer may return before Stripe delivers its webhook.
      for (let attempt = 0; attempt < 8; attempt++) {
        const response = await fetch(statusUrl, { cache: 'no-store' });
        status = await response.json();
        if (!response.ok) throw new Error(status.error);
        if (status.status !== 'processing') break;
        if (attempt < 7) await new Promise(resolve => setTimeout(resolve, 2000));
      }
      if (status.paid) {
        const total = new Intl.NumberFormat('en-GB', {
          style: 'currency', currency: status.currency.toUpperCase(),
        }).format(status.total / 100);
        result.textContent = status.mode === 'test'
          ? 'Test payment confirmed · ' + total
          : 'Payment confirmed · ' + total;
        clearPurchasedBag(sessionId);
        history.replaceState(null, '', location.pathname);
      } else if (status.status === 'processing') {
        result.textContent = 'Payment confirmation is pending. Please refresh this page to check again. Do not pay again.';
      } else if (status.status === 'failed') {
        if (savedCheckout()?.id === sessionId) saveCheckout(null);
        result.textContent = 'Payment was not completed. Your bag is saved and you can try again.';
        history.replaceState(null, '', location.pathname);
      } else {
        result.textContent = 'Payment has not been confirmed. Your bag is still saved.';
      }
    } catch {
      result.textContent = 'Payment could not be verified. Reload this page to check again.';
    }
  }
  displayCheckoutResult();
})();

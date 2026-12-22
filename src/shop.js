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
    const title = q ? 'Results for “' + q + '”' : categories.join(' & ') || (sort === 'best-selling' ? 'Bestsellers' : 'New arrivals');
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


  document.addEventListener('submit', event => {
    if (event.target.matches('[data-cart-form]')) event.preventDefault();
  });
  document.addEventListener('click', async event => {
    const button = event.target.closest('[name=checkout]');
    if (!button) return;
    event.preventDefault();
    const summary = Object.entries(bag).map(([id,qty])=>{
      const {product,variant} = variants.get(id);
      return product.title+' · '+variant.title+' × '+qty+' — '+money(product.price*qty);
    }).join('\n');
    try {
      await navigator.clipboard.writeText(summary+'\n'+note);
      button.textContent='Bag copied';
      setTimeout(()=>button.textContent='Copy bag details',2000);
    } catch { window.prompt('Copy bag details',summary); }
  });
})();

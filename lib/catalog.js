const catalogue = require('../catalog.json');
const sizeOrder = ['XS', 'S', 'M', 'L', 'XL'];

function productVariants(product) {
  return product.sizes.map(size => ({
    id: product.id * 100 + sizeOrder.indexOf(size),
    size,
    title: product.color + ' / ' + size,
    sku: 'ELAN-' + product.id + '-' + size,
    price: product.price,
    available: !product.unavailable.includes(size),
  }));
}

module.exports = { catalogue, productVariants };

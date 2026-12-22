const {Liquid}=require("liquidjs"), fs=require('fs');
const { catalogue, productVariants } = require('./lib/catalog');
const read=f=>fs.readFileSync(f,'utf8'), json=f=>JSON.parse(read(f)), write=(f,v)=>fs.writeFileSync('dist/'+f,v);
const files=__dirname+'/snippets';
fs.mkdirSync('dist',{recursive:true});
fs.cpSync('assets','dist/assets',{recursive:true});
fs.cpSync('src','dist',{recursive:true});
const trans=json('locales/en.default.json'), settings=json('config/settings_data.json').current;
const routes={root_url:'index.html',cart_url:'bag.html',all_products_collection_url:'collection.html',collections_url:'collection.html',search_url:'collection.html'};
const products=catalogue.map(product=>{
 const {id,handle,title,price,color,type,desc,rgb,photos,sizes,notes} = product;
 const media=photos.map((url,k)=>{
  if (!fs.existsSync(url)) throw Error('Missing photo: '+url);
  const photo={presentation:{focal_point:'50% 50%'},url,width:720,height:900,alt:title};
  return {...photo,preview_image:photo,media_type:'image',id:k+1};
 });
 const variants=productVariants(product).map(variant=>({
  ...variant, inventory_management: null, inventory_policy: 'deny', options: [color, variant.size]
 }));
 const current=variants.find(v=>v.available && v.options[1]==='S') || variants.find(v=>v.available) || variants[0];
 const custom=Object.fromEntries(Object.entries(notes).map(([key,value])=>[key,{value}]));
 return {metafields:{custom},id,handle,title,price,color,type,url:'product.html?piece='+handle,description:'<p>'+desc+'</p>',media,images:media,featured_image:media[0],available:current.available,has_only_default_variant:false,tags:[],vendor:'Élan',variants,selected_or_first_available_variant:current,first_available_variant:variants[0],options_with_values:[{name:'Colour',position:1,values:[{name:color,selected:true,swatch:{color:{rgb}}}],selected_value:color},{name:'Size',position:2,values:sizes.map(name=>({name,selected:name===current.options[1]})),selected_value:current.options[1]}]};
});
const collection={title:'New arrivals',url:'collection.html',all_products_count:products.length,products_count:products.length,products,default_sort_by:'created-descending',sort_options:[['created-descending','Newest first'],['price-ascending','Price, low to high'],['price-descending','Price, high to low']].map(([value,name])=>({value,name})),filters:[{type:'list',label:'Category',active_values:[],values:['Dresses','Tops','Trousers'].map(label=>({label,value:label,count:products.filter(p=>p.type===label).length,param_name:'category'}))},{type:'list',label:'Size',active_values:[],values:['XS','S','M','L','XL'].map(label=>({label,value:label,count:products.filter(p=>p.variants.some(v=>v.available && v.options[1]===label)).length,param_name:'size'}))}]};
const links=[['New in','collection.html'],['Dresses','collection.html?category=Dresses'],['Tops','collection.html?category=Tops'],['Trousers','collection.html?category=Trousers'],['Our story','index.html#shopify-section-atelier']].map(([title,url])=>({title,url,links:[]}));
const cart={item_count:1,total_price:products[0].price,empty:false,items:[{product:products[0],variant:products[0].selected_or_first_available_variant,image:products[0].featured_image,key:products[0].selected_or_first_available_variant.id+':bag',url:products[0].url,quantity:1,original_line_price:products[0].price,final_line_price:products[0].price}]};
const globals={settings,shop:{name:'Élan',customer_accounts_enabled:false,email:''},routes,linklists:{'main-menu':{links},footer:{links}},collections:{all:collection},collection,cart,request:{page_type:'index',design_mode:false},template:{name:'index'},paginate:{pages:1}};
const liquid=new Liquid({root:files,extname:'.liquid',globals,cache:true,jsTruthy:false});
liquid.registerFilter('metafield_tag',field=>field?.value||'');
liquid.registerFilter('preload_tag',()=> '');
liquid.registerFilter('asset_url',input=>'assets/'+input);
liquid.registerFilter('image_url',input=>input?.url);
liquid.registerFilter('money',n=>'£'+Number(n/100).toFixed(2));
liquid.registerFilter('money_with_currency',n=>'£'+Number(n/100).toFixed(2)+' GBP');

liquid.registerFilter('t',(key,...opts)=>{
 let raw=key.split('.').reduce((a,k)=>a?.[k],trans);
 for(const [k,v] of opts)raw=raw?.replace('{{ '+k+' }}',v);
 return raw||key;
});
function render(s,ctx={}){return liquid.parseAndRenderSync(s,ctx).replace(/ +\n/g,'\n').replace(/\n\s*\n/g,'\n').replace(/<img[^>]+>/g, img => img.replace(/\s+srcset="[^"]*"/g,'')).replace(/<source media="[^"]+"\s*>/g,'');}
const home=json('templates/index.json'),header=json('sections/header-group.json'),footer=json('sections/footer-group.json'),productPage=json('templates/product.json'),catalog=json('templates/collection.json'),bag=json('templates/cart.json');
function section(id,obj,index=1,product){
 const config=structuredClone(obj);
 const blocks=(config.block_order||[]).map(id=>({id,...config.blocks[id]}));
 if(config.type==='featured-collection')config.settings.collection=collection;
 const data={id,index,settings:config.settings,blocks};
 const html=render(read('sections/'+config.type+'.liquid'),{section:data,product}).replace(/[ \t]+$/gm,'');
 return '<div class="shopify-section" id="shopify-section-'+id+'">'+html+'</div>';
}
function group(obj){return obj.order.map((id,i)=>obj.sections[id].disabled?'':section(id,obj.sections[id],i+1)).join('\n')}
function snippet(name){return render(read('snippets/'+name+'.liquid'))}
function getProduct(p){globals.product=p;return section('product',productPage.sections.main,1,p)}
function quickView(p){return section('quick',{type:'quick-view',settings:{button_label:'Add to bag'}},1,p)}
function cartDrawer(){return section('cart-drawer',{type:'cart-drawer',settings:{}})}
let css=read('snippets/css-variables.liquid');css=render(css.replace(/{{ [a-z_]+ \| font_face: [^}]+}}/g,'')).replace(/--font-heading--family: .*;/,'--font-heading--family: "Cormorant Garamond", Garamond, Georgia, serif;').replace(/--font-(body|subheading)--family: .*;/g,'--font-$1--family: Inter, "Helvetica Neue", Arial, sans-serif;').replace(/--font-(heading|body|subheading)--weight: .*;/g,(_,n)=>'--font-'+n+'--weight: '+(n==='subheading'?500:400)+';').replace(/--font-(heading|body|subheading)--style: .*;/g,'--font-$1--style: normal;');
for (const [type,name,title] of [['index','index','Countryside collection'],['product','product','Product'],['collection','collection','Collection'],['cart','bag','Your bag']]) {
 globals.request.page_type=globals.template.name=type;
 const main=type==='index'?group(home):type==='product'?getProduct(products[0]):type==='cart'?section('main',bag.sections.main):section('main',catalog.sections.main);
 const checkoutResult=type==='cart'?'<section class="container checkout-result" data-checkout-result role="status" hidden></section>':'';
 const html='<!doctype html>\n<html lang="en" class="js" data-animations="true"><head>\n<meta charset="utf-8"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">\n<title>'+title+' · Élan</title>\n'+css+'\n<link rel="stylesheet" href="assets/theme.css">\n<script src="store.js" defer></script><script src="shop.js" defer></script><script src="theme.js" defer></script>\n</head>\n<body class="template-'+type+'" data-cart-type="drawer">\n'+group(header)+'\n<main id="MainContent" class="main-content">'+checkoutResult+main+'</main><p style="text-align:center;padding:1rem">Sample collection</p>\n'+group(footer)+'\n'+cartDrawer()+'\n'+['search-modal','quick-view-modal','zoom-modal','toast'].map(snippet).join('\n')+'\n</body></html>\n';
 write(name+'.html',html)
}
globals.request.page_type=globals.template.name='product';
const store={products:products.map(p=>({handle:p.handle,photo:p.featured_image.url,title:p.title,price:p.price,type:p.type,color:p.color,variants:p.variants.map(v=>({id:v.id,title:v.title,available:v.available,size:v.options[1]})),detail:p===products[0]?'':getProduct(p),quick:quickView(p)}))};
globals.request.page_type=globals.template.name='cart';
cart.empty=true;cart.item_count=cart.total_price=0;cart.items=[];
store.emptyDrawer=cartDrawer();store.emptyPage=section('main',bag.sections.main);
write('store.js','// Catalogue and cart views generated by build.js.\nwindow.elanStore = '+JSON.stringify(store,null,2)+';\n');

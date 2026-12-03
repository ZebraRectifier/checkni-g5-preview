import { expect, test } from '@playwright/test';
import { openBasket, openStores as stores, openStoreDetails } from './helpers/pixel-surface.mjs';
import { WEEKLY_ROUTE_PRODUCTS } from '../../src/catalog/weeklyRouteProducts.mjs';
import { resolveGlobusMoscowRegionStore } from '../../src/data/globusMoscowRegionStores.mjs';
import { PEREKRESTOK_WEEKLY_SCOPE } from '../../src/ports/weeklyRetailCatalogPort.mjs';
import { GUIDED_BASKET_COMPARISON_KEY } from '../../src/state/guidedBasketComparison.mjs';

const basketKey = 'checkni.surface.basket.v1';
const milk = WEEKLY_ROUTE_PRODUCTS[0];
const basket = [{id:milk.id,name:milk.name,unit:milk.unit,quantity:3}];
const address = {label:'Московская область, Пушкино, Красноармейское шоссе, 105',lat:56.013,lon:37.847,precision:'house'};
const oldSelection = {version:1,scopes:[{retailerId:'magnit',storeId:'magnit-777312'},
  {retailerId:'perekrestok',storeId:PEREKRESTOK_WEEKLY_SCOPE.storeId}],
  bindings:[{productId:milk.id,sourceProductId:'42',groupKey:'milk',retailerId:'magnit',allowPoultryCuts:false}],
  unresolvedGroupKeys:[]};

async function setup(page, {defer = null, saved = false} = {}) {
  const exactReads = [];
  await page.addInitScript(({basketKey,basket,saved,guidedKey,oldSelection})=>{
    if (sessionStorage.getItem('place-regression-fixture')) return;
    sessionStorage.setItem('place-regression-fixture','true');
    localStorage.setItem(basketKey,JSON.stringify(basket));
    if (saved) localStorage.setItem(guidedKey,JSON.stringify(oldSelection));
  },{basketKey,basket,saved,guidedKey:GUIDED_BASKET_COMPARISON_KEY,oldSelection});
  // No real price/geocoding traffic. Run the real client, offer validation and Core on fixtures.
  await page.route(/^https:\/\/.*\.supabase\.co\//u, async route=>{
    const url=new URL(route.request().url());
    const json=payload=>route.fulfill({json:payload,headers:{'access-control-allow-origin':'*'}});
    if (url.pathname.endsWith('/nearby-address')) return json({version:1,candidates:[address]});
    const storeId=/^eq\.globus-store-(5011|5020)$/u.exec(url.searchParams.get('store_id')??'')?.[1];
    if (url.pathname.endsWith('/retail_catalog_items') && storeId && url.searchParams.has('source_product_id')) {
      exactReads.push(storeId);
      if (defer) await defer;
      const store=resolveGlobusMoscowRegionStore(storeId);
      return json([{retailer_id:'globus',store_id:'globus-store-'+storeId,store_name:store.name,
        locality_id:'city-moscow',locality_name:'Москва',source_product_id:milk.sourceProductId,
        name:milk.sourceName,weight_text:milk.unit,product_url:milk.productUrl,source_url:milk.categoryUrl,
        price_minor:storeId==='5011'?10000:15000,currency:'RUB',availability:'unknown',
        observed_at:new Date(Date.now()-1000).toISOString(),sales_channel:'store',price_condition:'regular',minimum_quantity:1,
        scope_binding:'same-source',binding_id:store.bindingId,location_label:store.address,scope_evidence_url:milk.categoryUrl,
        quantity_semantics:{packageType:'piece',basketStep:1,basketMinVolume:1,unitPriceText:'1 шт'}}]);
    }
    return json([]);
  });
  await page.route('**/nearbyGroceryStores.json', route=>route.fulfill({json:{
    schemaVersion:1,region:'moscow-and-oblast',exhaustive:false,priceEvidence:false,stores:[],observedAt:new Date().toISOString()
  }}));
  await page.goto('/?comparison=observed&catalog=retail#shop');
  return exactReads;
}
async function selectGlobus(page) {
  await stores(page);
  await page.locator('#retail-store-card').click();
  await page.locator('#pixel-address-chooser [data-store-id="5011"]').click();
  await expect(page.locator('#pixel-storefront')).toBeVisible();
}
async function lookup(page) {
  const nearby=page.locator('#nearby-shopping');
  await expect(page.locator('#nearby-address')).toBeVisible();
  await page.locator('#nearby-address').fill(address.label);
  await page.locator('#nearby-address-search').click();
  await expect(nearby.getByRole('button',{name:address.label,exact:true})).toBeVisible();
}
async function verifyBlocked(page) {
  await expect(page.locator('#compare-basket')).toBeDisabled();
  await expect(page.getByRole('heading',{name:'Выбери магазин для корзины'})).toBeVisible();
  await expect(page.locator('[aria-label="Результат по наблюдаемым ценам"]')).toHaveCount(0);
  expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),basketKey)).toEqual(basket);
}

test('draft address leaves the result intact; confirmed place hides it through Back and reload',async({page})=>{
  const reads=await setup(page);
  await selectGlobus(page);
  await openStoreDetails(page);
  await page.locator('#globus-compare-address').selectOption('5020');
  await openBasket(page);
  await page.locator('#compare-basket').click();
  const result=page.locator('[aria-label="Результат по наблюдаемым ценам"]');
  await expect(result).toContainText('Глобус Красногорск');
  await expect(result).toContainText('300,00 ₽');
  expect([...reads].sort()).toEqual(['5011','5020']);

  await stores(page);
  await lookup(page);
  await openBasket(page);
  await expect(result).toContainText('Глобус Красногорск');

  await page.goBack();
  await page.getByRole('button',{name:address.label,exact:true}).click();
  await openBasket(page);
  const previousReads=reads.length;
  await verifyBlocked(page);
  await page.goBack();
  await page.goForward();
  await verifyBlocked(page);
  await page.reload();
  await verifyBlocked(page);
  expect(reads).toHaveLength(previousReads);

  await page.getByRole('button',{name:'К выбору магазина'}).click();
  await selectGlobus(page);
  await openStoreDetails(page);
  await page.locator('#globus-store-address').selectOption('5020');
  await openBasket(page);
  await page.locator('#compare-basket').click();
  await expect(result).toContainText('Глобус Медведково');
  await expect(result).not.toContainText('Глобус Красногорск');
  expect(reads.slice(previousReads)).toEqual(['5020']);
});

test('a late result cannot return after the place is confirmed',async({page})=>{
  let release;
  const defer=new Promise(resolve=>{release=resolve;});
  const reads=await setup(page,{defer});
  try {
    await selectGlobus(page);
    await openBasket(page);
    await page.locator('#compare-basket').click();
    await expect.poll(()=>reads.length).toBeGreaterThan(0);
    await stores(page);
    await lookup(page);
    await page.getByRole('button',{name:address.label,exact:true}).click();
    await openBasket(page);
    await verifyBlocked(page);
    const response=page.waitForResponse(r=>r.url().includes('source_product_id=in.'));
    release();
    await response;
    await verifyBlocked(page);
  } finally { release(); }
});

test('changing or removing a place preserves the saved basket but retires the old guided choice',async({page})=>{
  await setup(page,{saved:true});
  await openBasket(page);
  await expect(page.locator('#compare-basket')).toHaveText('Сравнить выбранные магазины');
  await stores(page);
  await lookup(page);
  await page.getByRole('button',{name:address.label,exact:true}).click();
  expect(await page.evaluate(key=>localStorage.getItem(key),GUIDED_BASKET_COMPARISON_KEY)).toBeNull();
  await selectGlobus(page);
  await openStoreDetails(page);
  await page.locator('#globus-store-address').selectOption('5020');
  await stores(page);
  await page.locator('.nearby-extra > summary').click();
  await page.locator('#nearby-shopping').getByRole('button',{name:'Убрать моё место'}).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await openBasket(page);
  await verifyBlocked(page);
  await page.reload();
  await verifyBlocked(page);
});

import {test,expect} from '@playwright/test';
import {openBasket,openStores} from './helpers/pixel-surface.mjs';

test('a dated Lenta card is saved without a price or an unselected store',async({page})=>{
  const milk = {
    retailer_id:'lenta',store_id:'lenta-public-web',store_name:'Лента · публичный каталог',
    locality_id:'country-ru-public-catalog',locality_name:'Россия',source_product_id:'901',
    name:'Молоко пастеризованное, 930 мл',weight_text:'930 мл',price_minor:7999,currency:'RUB',
    price_condition:'loyalty-card-1',availability:'unknown',product_url:'https://lenta.com/product/milk-901/',
    source_url:'https://lenta.com/catalog/molochnye-produkty/',observed_at:'2026-10-01T12:00:00Z'
  };
  await page.route('**/rest/v1/retail_catalog_categories**',r=>r.fulfill({json:[]}));
  await page.route('**/rest/v1/retail_catalog_items**',r=>r.fulfill({json:
    new URL(r.request().url()).searchParams.get('store_id')==='eq.lenta-public-web'?[milk]:[]}));
  await page.goto('/?comparison=observed&catalog=retail#shop');
  await page.locator('#retail-store-card-lenta').click();
  await page.locator('#product-search').fill('молоко');
  await page.locator('#product-search').press('Enter');
  const card=page.locator('#product-grid .product-card').first();
  await card.getByRole('button',{name:/^Добавить .*в список без цены$/u}).click();
  await card.getByRole('button',{name:/Информация о товаре/u}).click();
  await page.getByRole('dialog').getByRole('button',{name:'В список без цены'}).click();
  await expect(card.locator('.pixel-quantity')).toHaveText('2');
  await openBasket(page);
  await expect(page.locator('#basket-view')).toContainText(milk.name);
  await expect(page.locator('#compare-basket')).toBeDisabled();
  await expect(page.getByRole('region',{name:'Адреса для сравнения'})).toHaveCount(0);
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('checkni.surface.basket.v1')));
  const note={id:'list:retail:lenta:lenta-public-web:901',name:milk.name,unit:'930 мл',quantity:2};
  expect(await saved()).toEqual([note]);
  await page.reload();
  expect(await saved()).toEqual([note]);
  await openStores(page);
  await page.locator('#retail-store-card').click();
  const chooser=page.locator('#pixel-address-chooser');
  await expect(chooser).toBeVisible();
  await chooser.getByRole('searchbox').fill('Пушкино');
  await chooser.locator('[data-store-id="5014"]').click();
  await expect(page.locator('#pixel-storefront')).toBeVisible();
  await openBasket(page);
  const places=page.getByRole('region',{name:'Адреса для сравнения'});
  await expect(places.locator('li')).toHaveCount(1);
  await expect(places).toContainText('Глобус');
  await page.locator('#compare-basket').click();
  await expect(page.locator('#comparison-output')).toContainText('Недостаточно данных');
  await expect(page.locator('#comparison-output')).not.toContainText('79,99');
  await page.reload();
  await expect(places.locator('li')).toHaveCount(1);
  expect(await saved()).toEqual([note]);
});
